const crypto = require("crypto");
const mongoose = require("mongoose");
const SharedAdminOrder = require("./models/SharedAdminOrder");
const SharedAdminCustomer = require("./models/SharedAdminCustomer");
const SharedAdminOrderNote = require("./models/SharedAdminOrderNote");
const {
  SharedAdminOrderCompleteIdempotency,
  COMPLETE_OPERATION,
} = require("./models/SharedAdminOrderCompleteIdempotency");
const { allocateOrderNumber } = require("./orderNumberSequence");
const {
  validateIdempotencyKey,
  reserveCreateOrderIdempotency,
  completeCreateOrderIdempotency,
  abandonCreateOrderIdempotency,
} = require("./orderCreateIdempotency");
const usersRolesService = require("./usersRoles.service");
const { PERMISSION, permissionsForRole } = require("./permissionsCatalog");
const SharedAdminPayment = require("./models/SharedAdminPayment");
const { emitOrderIntegrationEvent } = require("./orderIntegrations");
const {
  formatOrder,
  loadOrderPayments,
  applyPaymentFieldsToOrder,
  ensureOrderPaymentFields,
  syncOrderPaymentState,
  completeOpenOrderInTransaction,
} = require("./ordersPaymentFormat");
const { recomputeOrderPaymentFields, serviceError } = require("./orderPaymentState");
const { assertOrderChargeNotInClosedPeriod } = require("./accounting/accounting.periodLock");
const { emitOrderIntegrationEvent } = require("./integrations/orderIntegrations");

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const STATUSES = ["draft", "open", "completed", "cancelled"];
const TERMINAL_STATUSES = new Set(["completed", "cancelled"]);
const PATCH_TARGET_STATUSES = ["draft", "open", "cancelled"];

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function illegalTransition(detail = "Illegal status transition") {
  const err = new Error(detail);
  err.status = 409;
  err.code = "illegal_transition";
  return err;
}

function idempotencyKeyReused(detail = "Idempotency-Key was already used for another order") {
  const err = new Error(detail);
  err.status = 422;
  err.code = "idempotency_key_reused";
  return err;
}

function encodeCursor(id) {
  return Buffer.from(String(id), "utf8").toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== "string") return null;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    return mongoose.isValidObjectId(raw) ? raw : null;
  } catch (_err) {
    return null;
  }
}

function parseDateBound(value, endOfDay = false) {
  const raw = cleanString(value);
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    const err = new Error("Invalid date filter");
    err.status = 400;
    throw err;
  }
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    d.setUTCHours(23, 59, 59, 999);
  }
  return d;
}

function buildSearchTokens(q) {
  const text = cleanString(q).toLowerCase();
  if (!text) return [];
  return [...new Set(text.split(/\s+/).filter((t) => t.length >= 2))];
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function assertOrgPermission(orgId, actor, permission) {
  const org = await usersRolesService.getOrg(orgId, actor);
  const allowed = permissionsForRole(org.callerRole);
  if (!allowed.includes(permission)) {
    const err = new Error("Forbidden");
    err.status = 403;
    throw err;
  }
  return org;
}

function formatShippingAddress(addr) {
  if (!addr || typeof addr !== "object") {
    return {
      line1: "",
      line2: "",
      city: "",
      state: "",
      postalCode: "",
      country: "",
    };
  }
  return {
    line1: addr.line1 || "",
    line2: addr.line2 || "",
    city: addr.city || "",
    state: addr.state || "",
    postalCode: addr.postalCode || "",
    country: addr.country || "",
  };
}

function formatLineItem(item) {
  return {
    name: item.name,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    lineTotalCents: item.lineTotalCents,
  };
}

async function hydrateAndFormatOrder(doc, options) {
  await ensureOrderPaymentFields(doc, options);
  const formatted = formatOrder(doc);
  formatted.shippingAddress = formatShippingAddress(doc.shippingAddress);
  formatted.lineItems = Array.isArray(doc.lineItems) ? doc.lineItems.map(formatLineItem) : [];
  return formatted;
}

function canPatchTransition(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  if (fromStatus === "draft" && (toStatus === "open" || toStatus === "cancelled")) return true;
  if (fromStatus === "open" && toStatus === "cancelled") return true;
  return false;
}

async function findCompleteIdempotencyRecord(orgId, idempotencyKey) {
  const key = cleanString(idempotencyKey);
  if (!key) return null;
  return SharedAdminOrderCompleteIdempotency.findOne({
    org: orgId,
    operation: COMPLETE_OPERATION,
    idempotencyKey: key,
  }).lean();
}

function replayStoredCompleteResponse(record) {
  return JSON.parse(JSON.stringify(record.responseBody));
}

async function persistCompleteIdempotency(orgId, orderId, idempotencyKey, responseBody) {
  const key = cleanString(idempotencyKey);
  if (!key) return;
  try {
    await SharedAdminOrderCompleteIdempotency.create({
      org: orgId,
      operation: COMPLETE_OPERATION,
      idempotencyKey: key,
      orderId,
      responseBody: JSON.parse(JSON.stringify(responseBody)),
    });
  } catch (err) {
    if (err.code === 11000) {
      const existing = await findCompleteIdempotencyRecord(orgId, key);
      if (existing && String(existing.orderId) !== String(orderId)) {
        throw idempotencyKeyReused();
      }
    }
    throw err;
  }
}

function applyListFilters(filter, query = {}) {
  const status = cleanString(query.status).toLowerCase();
  if (status && STATUSES.includes(status)) filter.status = status;
  const createdFrom = parseDateBound(query.createdFrom || query.createdAfter);
  const createdTo = parseDateBound(query.createdTo || query.createdBefore, true);
  if (createdFrom || createdTo) {
    filter.createdAt = {};
    if (createdFrom) filter.createdAt.$gte = createdFrom;
    if (createdTo) filter.createdAt.$lte = createdTo;
  }
}

async function listOrdersPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_READ);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursorId = decodeCursor(query.cursor);
  const filter = { org: orgId };
  applyListFilters(filter, query);
  if (cursorId) filter._id = { $lt: new mongoose.Types.ObjectId(cursorId) };

  const docs = await SharedAdminOrder.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = docs.length > limit;
  const items = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor = hasMore ? encodeCursor(items[items.length - 1]._id) : null;
  return {
    items: await Promise.all(
      items.map((doc) => hydrateAndFormatOrder(doc, { persist: false }))
    ),
    nextCursor,
  };
}

async function searchOrdersPage(orgId, actor, body = {}, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_READ);
  const q = cleanString(body.q);
  if (!q) {
    const err = new Error("q is required");
    err.status = 400;
    throw err;
  }
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursorId = decodeCursor(query.cursor);
  const filter = { org: orgId };
  applyListFilters(filter, query);
  const tokens = buildSearchTokens(q);
  if (tokens.length) {
    filter.$and = tokens.map((token) => ({
      $or: [
        { customerEmail: new RegExp(escapeRegex(token), "i") },
        { customerFirstName: new RegExp(escapeRegex(token), "i") },
        { customerLastName: new RegExp(escapeRegex(token), "i") },
        { customerPhone: new RegExp(escapeRegex(token), "i") },
        { searchTokens: token },
      ],
    }));
  }
  if (cursorId) filter._id = { $lt: new mongoose.Types.ObjectId(cursorId) };

  const docs = await SharedAdminOrder.find(filter)
    .select("+searchTokens")
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = docs.length > limit;
  const items = hasMore ? docs.slice(0, limit) : docs;
  const nextCursor = hasMore ? encodeCursor(items[items.length - 1]._id) : null;
  return {
    items: await Promise.all(
      items.map((doc) => hydrateAndFormatOrder(doc, { persist: false }))
    ),
    nextCursor,
  };
}

function formatOrderNote(doc) {
  return {
    id: String(doc._id),
    body: doc.body,
    createdAt: doc.createdAt,
    createdBy: doc.createdBy ? String(doc.createdBy) : null,
  };
}

async function loadOrderNotesForResponse(orgId, orderId, limit = 50) {
  const rows = await SharedAdminOrderNote.find({ org: orgId, orderId })
    .sort({ _id: -1 })
    .limit(limit)
    .lean();
  return rows.map(formatOrderNote);
}

async function getOrder(orgId, actor, orderId) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_READ);
  const doc = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!doc) {
    const err = new Error("Not found");
    err.status = 404;
    throw err;
  }
  const formatted = await hydrateAndFormatOrder(doc, { persist: false });
  formatted.notes = await loadOrderNotesForResponse(orgId, orderId);
  return formatted;
}

function validationError(message, field) {
  const err = new Error(message);
  err.status = 422;
  err.code = "unprocessable_entity";
  if (field) err.field = field;
  return err;
}

function parseMinorMoney(value, field) {
  if (value === undefined || value === null) return 0;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) {
    throw validationError(`${field} must be a non-negative integer amount`, field);
  }
  return n;
}

function normalizeCurrency(raw) {
  const currency = cleanString(raw).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw validationError("currency must be a 3-letter ISO code", "currency");
  }
  return currency;
}

function parseLineItemsInput(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw validationError("items must include at least one line item", "items");
  }
  if (items.length > 200) {
    throw validationError("items cannot exceed 200 lines", "items");
  }
  return items.map((row, index) => {
    const title = cleanString(row.title || row.name);
    if (!title || title.length > 300) {
      throw validationError("each item needs a title", `items[${index}].title`);
    }
    const quantity = Number(row.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
      throw validationError("quantity must be between 1 and 10000", `items[${index}].quantity`);
    }
    const unitPriceCents = parseMinorMoney(
      row.unitPrice ?? row.unitPriceCents,
      `items[${index}].unitPrice`
    );
    const lineTotalCents = unitPriceCents * quantity;
    return { name: title.slice(0, 200), quantity, unitPriceCents, lineTotalCents };
  });
}

function customerNotFound() {
  const err = new Error("Customer not found");
  err.status = 404;
  err.code = "customer_not_found";
  return err;
}

function hashCreateOrderBody(body) {
  return crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

function normalizeCreateOrderRequest(body) {
  return {
    currency: body.currency,
    status: body.status,
    items: body.items,
    customerId: body.customerId ?? body.customer?.customerId ?? null,
    customer: body.customer,
    shippingAddress: body.shippingAddress,
    metadata: body.metadata,
    discountTotal: body.discountTotal,
    taxTotal: body.taxTotal,
    shippingTotal: body.shippingTotal,
  };
}

function parseMetadataInput(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw validationError("metadata must be an object", "metadata");
  }
  const json = JSON.stringify(raw);
  if (json.length > 8192) {
    throw validationError("metadata is too large", "metadata");
  }
  return JSON.parse(json);
}

function parseShippingAddressInput(raw) {
  if (raw === undefined || raw === null) return formatShippingAddress(null);
  if (typeof raw !== "object") throw validationError("shippingAddress must be an object", "shippingAddress");
  return formatShippingAddress(raw);
}

function splitGuestName(name) {
  const parts = cleanString(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

async function resolveCustomerFields(orgId, body) {
  const requestedId = body.customerId ?? body.customer?.customerId ?? null;
  if (requestedId != null && requestedId !== "") {
    if (!mongoose.isValidObjectId(requestedId)) throw customerNotFound();
    const customer = await SharedAdminCustomer.findOne({ _id: requestedId, org: orgId }).lean();
    if (!customer) throw customerNotFound();
    return {
      customerId: customer._id,
      customerFirstName: customer.firstName || "",
      customerLastName: customer.lastName || "",
      customerEmail: customer.email || "",
      customerPhone: customer.phone || "",
    };
  }
  const guest = body.customer;
  if (guest && typeof guest === "object") {
    let firstName = cleanString(guest.firstName);
    let lastName = cleanString(guest.lastName);
    if (!firstName && !lastName) {
      const split = splitGuestName(guest.name);
      firstName = split.firstName;
      lastName = split.lastName;
    }
    return {
      customerId: null,
      customerFirstName: firstName.slice(0, 80),
      customerLastName: lastName.slice(0, 80),
      customerEmail: cleanString(guest.email).slice(0, 320),
      customerPhone: cleanString(guest.phone).slice(0, 40),
    };
  }
  return {
    customerId: null,
    customerFirstName: "",
    customerLastName: "",
    customerEmail: "",
    customerPhone: "",
  };
}

function isOrderNumberDuplicateError(err) {
  return err?.code === 11000 && err?.keyPattern && err.keyPattern.orderNumber;
}

async function createOrder(orgId, actor, body = {}, idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_CREATE);
  const key = validateIdempotencyKey(idempotencyKey);
  const normalizedRequest = normalizeCreateOrderRequest(body);
  const requestHash = hashCreateOrderBody(normalizedRequest);

  let idemReserved = false;
  if (key) {
    const reservation = await reserveCreateOrderIdempotency({
      orgId,
      idempotencyKey: key,
      requestHash,
    });
    if (reservation.replay) return reservation.replay;
    idemReserved = Boolean(reservation.reserved);
  }

  try {
    const currency = normalizeCurrency(body.currency);
    const statusRaw = cleanString(body.status || "draft").toLowerCase();
    if (!["draft", "open"].includes(statusRaw)) {
      throw validationError("status must be draft or open", "status");
    }
    const lineItems = parseLineItemsInput(body.items);
    const subtotalCents = lineItems.reduce((sum, row) => sum + row.lineTotalCents, 0);
    const discountCents = parseMinorMoney(body.discountTotal, "discountTotal");
    const taxCents = parseMinorMoney(body.taxTotal, "taxTotal");
    const shippingCents = parseMinorMoney(body.shippingTotal, "shippingTotal");
    if (discountCents > subtotalCents) {
      throw validationError("discountTotal cannot exceed subtotal", "discountTotal");
    }
    const totalCents = subtotalCents - discountCents + taxCents + shippingCents;
    if (totalCents < 0) {
      throw validationError("order total cannot be negative", "total");
    }

    const customerFields = await resolveCustomerFields(orgId, body);
    const shippingAddress = parseShippingAddressInput(body.shippingAddress);
    const metadata = parseMetadataInput(body.metadata);
    const now = new Date();

    const probeBase = {
      org: orgId,
      status: statusRaw,
      openedAt: statusRaw === "open" ? now : null,
      ...customerFields,
    };
    const probe = new SharedAdminOrder(probeBase);
    if (statusRaw === "open") {
      await assertOrderChargeNotInClosedPeriod(orgId, probe);
    }

    let created;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const orderNumber = await allocateOrderNumber(orgId);
      const draftOrder = {
        org: orgId,
        orderNumber,
        status: statusRaw,
        currency,
        lineItems,
        subtotalCents,
        discountCents,
        taxCents,
        shippingCents,
        totalCents,
        shippingAddress,
        metadata,
        openedAt: statusRaw === "open" ? now : null,
        ...customerFields,
      };
      try {
        created = await SharedAdminOrder.create(draftOrder);
        break;
      } catch (err) {
        if (!key && isOrderNumberDuplicateError(err) && attempt < 2) continue;
        throw err;
      }
    }
    if (!created) {
      const err = new Error("Could not create order");
      err.status = 500;
      err.code = "internal_error";
      throw err;
    }

    const response = await hydrateAndFormatOrder(created, { persist: false });
    response.notes = [];

    if (key) {
      await completeCreateOrderIdempotency(orgId, key, response);
    }

    setImmediate(() => {
      emitOrderIntegrationEvent(orgId, "order.created", created).catch(() => {});
    });

    return response;
  } catch (err) {
    if (idemReserved && key) {
      await abandonCreateOrderIdempotency(orgId, key).catch(() => {});
    }
    throw err;
  }
}

async function cancelOrder(orgId, actor, orderId, body = {}, _idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_CANCEL);
  validateIdempotencyKey(_idempotencyKey);
  const cancelReason =
    body && body.reason !== undefined && body.reason !== null ? cleanString(body.reason).slice(0, 500) : "";
  const doc = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!doc) {
    const err = new Error("Not found");
    err.status = 404;
    throw err;
  }
  if (doc.status === "cancelled") {
    return hydrateAndFormatOrder(doc);
  }
  if (doc.status === "completed") {
    throw illegalTransition("Order cannot be cancelled from its current status");
  }
  await assertOrderChargeNotInClosedPeriod(orgId, doc);
  const payments = await loadOrderPayments(orgId, orderId);
  await ensureOrderPaymentFields(doc);
  const computed = recomputeOrderPaymentFields(doc, payments);
  applyPaymentFieldsToOrder(doc, computed);
  if (computed.paidTotalCents > computed.refundedTotalCents) {
    throw serviceError("Refund received payments before cancelling", {
      status: 409,
      code: "balance_not_refunded",
    });
  }

  await applyOrderStatusTransitionTransactional(orgId, orderId, "cancelled", { cancelReason });
  const refreshed = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  const response = await hydrateAndFormatOrder(refreshed);
  setImmediate(() => {
    emitOrderIntegrationEvent(orgId, "order.cancelled", refreshed).catch(() => {});
  });
  return response;
}

async function listOrderNotesPage(orgId, actor, orderId, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_READ);
  const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId }).select("_id");
  if (!order) {
    const err = new Error("Not found");
    err.status = 404;
    throw err;
  }
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursorId = decodeCursor(query.cursor);
  const filter = { org: orgId, orderId };
  if (cursorId) filter._id = { $lt: new mongoose.Types.ObjectId(cursorId) };

  const docs = await SharedAdminOrderNote.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = docs.length > limit;
  const pageRows = hasMore ? docs.slice(0, limit) : docs;
  return {
    items: pageRows.map(formatOrderNote),
    nextCursor: hasMore ? encodeCursor(pageRows[pageRows.length - 1]._id) : null,
  };
}

async function createOrderNote(orgId, actor, orderId, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_UPDATE);
  const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId }).select("_id");
  if (!order) {
    const err = new Error("Not found");
    err.status = 404;
    throw err;
  }
  if (typeof body.body !== "string") {
    throw validationError("body must be a string", "body");
  }
  const noteBody = cleanString(body.body);
  if (!noteBody) {
    throw validationError("body is required", "body");
  }
  if (noteBody.length > 2000) {
    throw validationError("body cannot exceed 2000 characters", "body");
  }
  const actorId = actor?._id || actor?.id;
  const doc = await SharedAdminOrderNote.create({
    org: orgId,
    orderId,
    body: noteBody,
    createdBy: mongoose.isValidObjectId(actorId) ? actorId : null,
  });
  return formatOrderNote(doc);
}

async function updateOrderStatus(orgId, actor, orderId, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_UPDATE);
  const doc = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!doc) {
    const err = new Error("Not found");
    err.status = 404;
    throw err;
  }
  if (TERMINAL_STATUSES.has(doc.status)) {
    throw illegalTransition();
  }
  await assertOrderChargeNotInClosedPeriod(orgId, doc);
  const status = cleanString(body.status).toLowerCase();
  if (status === "cancelled") {
    await assertOrderChargeNotInClosedPeriod(orgId, doc);
    await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_CANCEL);
    const payments = await loadOrderPayments(orgId, orderId);
    await ensureOrderPaymentFields(doc);
    const computed = recomputeOrderPaymentFields(doc, payments);
    applyPaymentFieldsToOrder(doc, computed);
    if (computed.paidTotalCents > computed.refundedTotalCents) {
      throw serviceError("Refund received payments before cancelling", {
        status: 409,
        code: "balance_not_refunded",
      });
    }
  }
  if (!PATCH_TARGET_STATUSES.includes(status)) {
    const err = new Error("status must be a valid order status");
    err.status = 400;
    throw err;
  }
  if (status === "completed") {
    const err = new Error("Use POST /orders/{orderId}/complete to complete an order");
    err.status = 400;
    throw err;
  }
  if (!canPatchTransition(doc.status, status)) {
    throw illegalTransition();
  }
  if (doc.status === status) {
    return hydrateAndFormatOrder(doc);
  }

  await applyOrderStatusTransitionTransactional(orgId, orderId, status);
  const refreshed = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  const eventType =
    status === "cancelled"
      ? "order.cancelled"
      : status === "refunded"
        ? "order.refunded"
        : "order.updated";
  setImmediate(() => {
    emitOrderIntegrationEvent(orgId, eventType, refreshed).catch(() => {});
  });
  return hydrateAndFormatOrder(refreshed);
}

async function applyOrderStatusTransitionTransactional(orgId, orderId, status, options = {}) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId }).session(session);
      if (!order) {
        const err = new Error("Not found");
        err.status = 404;
        throw err;
      }
      if (TERMINAL_STATUSES.has(order.status)) {
        throw illegalTransition();
      }
      if (!canPatchTransition(order.status, status)) {
        throw illegalTransition();
      }
      const payments = await SharedAdminPayment.find({ org: orgId, orderId })
        .sort({ createdAt: 1 })
        .session(session)
        .lean();
      if (status === "cancelled") {
        const computed = recomputeOrderPaymentFields(order, payments);
        if (computed.paidTotalCents > computed.refundedTotalCents) {
          throw serviceError("Refund received payments before cancelling", {
            status: 409,
            code: "balance_not_refunded",
          });
        }
        order.paymentStatus = "cancelled";
        if (!order.cancelledAt) {
          order.cancelledAt = new Date();
        }
        if (options.cancelReason) {
          order.cancelReason = options.cancelReason;
        }
      }
      if (status === "open" && !order.openedAt) {
        order.openedAt = new Date();
      }
      order.status = status;
      await syncOrderPaymentState(order, payments, { session });
    });
  } finally {
    await session.endSession();
  }
}

async function completeOrder(orgId, actor, orderId, idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_UPDATE);
  const existing = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!existing) {
    const err = new Error("Not found");
    err.status = 404;
    throw err;
  }
  const key = cleanString(idempotencyKey);
  if (key) {
    const idem = await findCompleteIdempotencyRecord(orgId, key);
    if (idem) {
      if (String(idem.orderId) !== String(orderId)) {
        throw idempotencyKeyReused();
      }
      return replayStoredCompleteResponse(idem);
    }
  }
  if (existing.status === "completed" || existing.status === "cancelled") {
    throw illegalTransition("Order cannot be completed from its current status");
  }
  if (existing.status !== "open") {
    throw illegalTransition("Order cannot be completed from its current status");
  }
  await assertOrderChargeNotInClosedPeriod(orgId, existing);
  await completeOpenOrderInTransaction(orgId, orderId);
  const completed = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  const body = await hydrateAndFormatOrder(completed);
  setImmediate(() => {
    emitOrderIntegrationEvent(orgId, "order.completed", completed).catch(() => {});
  });
  if (key) {
    await persistCompleteIdempotency(orgId, completed._id, key, body);
    completed.completeIdempotencyKey = key;
    completed.completeIdempotencyResponse = JSON.parse(JSON.stringify(body));
    await completed.save();
  }
  return body;
}

module.exports = {
  listOrdersPage,
  searchOrdersPage,
  getOrder,
  createOrder,
  cancelOrder,
  listOrderNotesPage,
  createOrderNote,
  updateOrderStatus,
  completeOrder,
  STATUSES,
  TERMINAL_STATUSES,
  buildSearchTokens,
  formatOrder,
  illegalTransition,
};