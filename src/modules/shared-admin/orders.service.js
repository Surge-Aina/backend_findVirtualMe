const mongoose = require("mongoose");
const SharedAdminOrder = require("./models/SharedAdminOrder");
const {
  SharedAdminOrderCompleteIdempotency,
  COMPLETE_OPERATION,
} = require("./models/SharedAdminOrderCompleteIdempotency");
const usersRolesService = require("./usersRoles.service");
const { PERMISSION, permissionsForRole } = require("./permissionsCatalog");
const SharedAdminPayment = require("./models/SharedAdminPayment");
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

async function getOrder(orgId, actor, orderId) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_READ);
  const doc = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!doc) {
    const err = new Error("Not found");
    err.status = 404;
    throw err;
  }
  return await hydrateAndFormatOrder(doc, { persist: false });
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

async function applyOrderStatusTransitionTransactional(orgId, orderId, status) {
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
  updateOrderStatus,
  completeOrder,
  STATUSES,
  TERMINAL_STATUSES,
  buildSearchTokens,
  formatOrder,
  illegalTransition,
};