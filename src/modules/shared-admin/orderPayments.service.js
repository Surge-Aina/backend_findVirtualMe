const crypto = require("crypto");
const mongoose = require("mongoose");
const SharedAdminOrder = require("./models/SharedAdminOrder");
const SharedAdminPayment = require("./models/SharedAdminPayment");
const SharedAdminOrderEvent = require("./models/SharedAdminOrderEvent");
const {
  RECORD_OPERATION,
  VOID_OPERATION,
  SharedAdminOrderPaymentIdempotency,
} = require("./models/SharedAdminOrderPaymentIdempotency");
const usersRolesService = require("./usersRoles.service");
const { PERMISSION, permissionsForRole } = require("./permissionsCatalog");
const {
  PAYMENT_METHODS,
  serviceError,
  recomputeOrderPaymentFields,
  resolveLegacyPaidBaselineCents,
  sumActivePaymentAmounts,
} = require("./orderPaymentState");
const {
  formatPayment,
  loadOrderPayments,
  syncOrderPaymentState,
} = require("./ordersPaymentFormat");
const {
  assertAccountingModulePeriodAllowsPosting,
  assertPaymentLedgerNotInClosedPeriod,
} = require("./accounting/accounting.periodLock");
const { redactPiiForLog } = require("./sharedAdminPii");
const { emitOrderPaymentIntegrationEvent } = require("./integrations/orderIntegrations");

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function idempotencyKeyReused(detail = "Idempotency-Key was already used for a different request") {
  return serviceError(detail, { status: 422, code: "idempotency_key_reused" });
}

function validationError(detail) {
  return serviceError(detail, { status: 422, code: "unprocessable_entity" });
}

function idempotencyInProgress(detail = "A request with this Idempotency-Key is still in progress") {
  return serviceError(detail, { status: 409, code: "idempotency_in_progress" });
}

function idempotencyRecordCompleted(record) {
  if (!record) return false;
  if (record.status === "completed") return true;
  return record.responseBody != null && record.status !== "pending";
}

const PAYMENT_CREATE_ALLOWED_FIELDS = new Set(["amount", "method", "note"]);

function parsePaymentCreateBody(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw validationError("request body must be a JSON object");
  }
  for (const field of Object.keys(body)) {
    if (!PAYMENT_CREATE_ALLOWED_FIELDS.has(field)) {
      throw validationError(`Unknown field: ${field}`);
    }
  }
  if (body.currency != null) {
    throw validationError("currency must not be sent on payment create");
  }
  if (body.amount === undefined || body.amount === null) {
    throw validationError("amount is required");
  }
  if (typeof body.amount !== "number" || !Number.isInteger(body.amount) || body.amount <= 0) {
    throw validationError("amount must be a positive integer in minor units");
  }
  if (body.method === undefined || body.method === null || body.method === "") {
    throw validationError("method is required");
  }
  if (typeof body.method !== "string") {
    throw validationError("method must be a supported payment method");
  }
  const method = cleanString(body.method);
  if (!PAYMENT_METHODS.includes(method)) {
    throw validationError("method must be a supported payment method");
  }
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") {
    throw validationError("note must be a string");
  }
  const note = body.note == null ? "" : cleanString(body.note);
  if (note.length > 500) {
    throw validationError("note must be at most 500 characters");
  }
  return { amount: body.amount, method, note };
}

function hashRequest(parts) {
  return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

async function assertOrgPermission(orgId, actor, permission) {
  const org = await usersRolesService.getOrg(orgId, actor);
  const allowed = permissionsForRole(org.callerRole);
  if (!allowed.includes(permission)) {
    throw serviceError("Forbidden", { status: 403, code: "forbidden" });
  }
  return org;
}

async function findIdempotencyRecord(orgId, operation, idempotencyKey) {
  const key = cleanString(idempotencyKey);
  if (!key) return null;
  return SharedAdminOrderPaymentIdempotency.findOne({
    org: orgId,
    operation,
    idempotencyKey: key,
  }).lean();
}

async function reservePaymentIdempotency({ orgId, operation, idempotencyKey, scopeKey, requestHash }) {
  try {
    await SharedAdminOrderPaymentIdempotency.create({
      org: orgId,
      operation,
      idempotencyKey,
      scopeKey,
      requestHash,
      status: "pending",
      responseBody: null,
    });
    return { reserved: true };
  } catch (err) {
    if (err.code !== 11000) throw err;
    const existing = await findIdempotencyRecord(orgId, operation, idempotencyKey);
    if (!existing) throw err;
    if (existing.scopeKey !== scopeKey || existing.requestHash !== requestHash) {
      throw idempotencyKeyReused();
    }
    if (idempotencyRecordCompleted(existing)) {
      return {
        reserved: false,
        replay: JSON.parse(JSON.stringify(existing.responseBody)),
      };
    }
    throw idempotencyInProgress();
  }
}

async function completePaymentIdempotency(orgId, operation, idempotencyKey, responseBody) {
  const snapshot = JSON.parse(JSON.stringify(responseBody));
  const updated = await SharedAdminOrderPaymentIdempotency.findOneAndUpdate(
    { org: orgId, operation, idempotencyKey, status: "pending" },
    { status: "completed", responseBody: snapshot },
    { new: true }
  );
  if (!updated) {
    const existing = await findIdempotencyRecord(orgId, operation, idempotencyKey);
    if (existing && idempotencyRecordCompleted(existing)) {
      return JSON.parse(JSON.stringify(existing.responseBody));
    }
    throw new Error("Idempotency record missing after payment create");
  }
  return snapshot;
}

async function abandonPaymentIdempotency(orgId, operation, idempotencyKey) {
  await SharedAdminOrderPaymentIdempotency.deleteOne({
    org: orgId,
    operation,
    idempotencyKey,
    status: "pending",
  });
}

async function checkIdempotency({
  orgId,
  operation,
  idempotencyKey,
  scopeKey,
  requestHash,
}) {
  const key = cleanString(idempotencyKey);
  if (!key) return null;
  const existing = await findIdempotencyRecord(orgId, operation, key);
  if (!existing) return null;
  if (existing.scopeKey !== scopeKey || existing.requestHash !== requestHash) {
    throw idempotencyKeyReused();
  }
  if (!idempotencyRecordCompleted(existing)) {
    throw idempotencyInProgress();
  }
  return JSON.parse(JSON.stringify(existing.responseBody));
}

async function persistIdempotency(orgId, operation, idempotencyKey, scopeKey, requestHash, responseBody) {
  try {
    await SharedAdminOrderPaymentIdempotency.create({
      org: orgId,
      operation,
      idempotencyKey,
      scopeKey,
      requestHash,
      status: "completed",
      responseBody: JSON.parse(JSON.stringify(responseBody)),
    });
  } catch (err) {
    if (err.code === 11000) {
      throw idempotencyKeyReused();
    }
    throw err;
  }
}

function formatOrderTotals(doc) {
  return {
    subtotalCents: doc.subtotalCents,
    taxCents: doc.taxCents ?? 0,
    totalCents: doc.totalCents,
    paidTotal: doc.paidTotalCents ?? 0,
    refundedTotal: doc.refundedTotalCents ?? 0,
    refundableAmount: doc.refundableAmountCents ?? 0,
  };
}

async function persistPaymentEvent(orgId, orderDoc, paymentDoc, eventType) {
  const payload = {
    orderEventId: new mongoose.Types.ObjectId().toString(),
    orderId: String(orderDoc._id),
    paymentId: String(paymentDoc._id),
    customerId: orderDoc.customerId ? String(orderDoc.customerId) : null,
    amount: paymentDoc.amount,
    currency: orderDoc.currency || "USD",
    paymentStatus: orderDoc.paymentStatus,
    totals: formatOrderTotals(orderDoc),
  };
  await SharedAdminOrderEvent.create({
    org: orgId,
    orderId: orderDoc._id,
    eventType,
    payload,
  });
  setImmediate(() => {
    emitOrderPaymentIntegrationEvent(orgId, eventType, payload).catch(() => {});
  });
  console.info(
    "shared_admin_order_event",
    redactPiiForLog({ eventType, payload })
  );
}

function assertRecordAllowed(orderDoc) {
  if (orderDoc.status === "cancelled" || orderDoc.paymentStatus === "cancelled") {
    throw serviceError("Order is cancelled", { status: 409, code: "order_cancelled" });
  }
  if (orderDoc.paymentStatus === "refunded") {
    throw serviceError("Payments cannot be recorded on a refunded order", {
      status: 409,
      code: "illegal_transition",
    });
  }
}

async function listOrderPaymentsPage(orgId, actor, orderId, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_READ);
  const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!order) throw serviceError("Not found", { status: 404, code: "not_found" });

  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const docs = await SharedAdminPayment.find({ org: orgId, orderId })
    .sort({ createdAt: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = docs.length > limit;
  const items = hasMore ? docs.slice(0, limit) : docs;
  return {
    items: items.map(formatPayment),
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
  };
}

async function createOrderPayment(orgId, actor, orderId, body = {}, idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_UPDATE);
  const key = cleanString(idempotencyKey);
  if (!key) {
    throw serviceError("Idempotency-Key header is required", {
      status: 400,
      code: "idempotency_key_required",
    });
  }
  const { amount, method, note } = parsePaymentCreateBody(body);

  const requestBody = { amount, method, ...(note ? { note } : {}) };
  const scopeKey = String(orderId);
  const requestHash = hashRequest([scopeKey, requestBody]);
  const idem = await reservePaymentIdempotency({
    orgId,
    operation: RECORD_OPERATION,
    idempotencyKey: key,
    scopeKey,
    requestHash,
  });
  if (!idem.reserved) return idem.replay;

  let reserved = true;
  let response;
  try {
    response = await recordOrderPaymentAtomic({
      orgId,
      actor,
      orderId,
      amount,
      method,
      note,
    });
    reserved = false;
    return await completePaymentIdempotency(orgId, RECORD_OPERATION, key, response);
  } catch (err) {
    if (reserved) {
      await abandonPaymentIdempotency(orgId, RECORD_OPERATION, key).catch(() => {});
    }
    throw err;
  }
}

function balanceDueForOrder(orderDoc, ledgerPaymentTotalCents) {
  const baseline = resolveLegacyPaidBaselineCents(orderDoc);
  const paidTotal = Math.min(
    orderDoc.totalCents,
    baseline + Math.max(0, ledgerPaymentTotalCents || 0)
  );
  return Math.max(0, orderDoc.totalCents - paidTotal);
}

async function recordOrderPaymentAtomic({ orgId, actor, orderId, amount, method, note }) {
  const session = await mongoose.startSession();
  let payment;
  let orderDoc;
  try {
    await session.withTransaction(async () => {
      const order = await SharedAdminOrder.findOne({
        _id: orderId,
        org: orgId,
        status: { $ne: "cancelled" },
      }).session(session);
      if (!order) {
        const snapshot = await SharedAdminOrder.findOne({ _id: orderId, org: orgId })
          .session(session)
          .lean();
        if (!snapshot) throw serviceError("Not found", { status: 404, code: "not_found" });
        assertRecordAllowed(snapshot);
        throw serviceError("Order is cancelled", { status: 409, code: "order_cancelled" });
      }
      assertRecordAllowed(order);
      await assertAccountingModulePeriodAllowsPosting(orgId, new Date(), { field: "payment" });

      const payments = await SharedAdminPayment.find({ org: orgId, orderId })
        .sort({ createdAt: 1 })
        .session(session)
        .lean();
      const activeSum = sumActivePaymentAmounts(payments);
      const baseline = resolveLegacyPaidBaselineCents(order);
      const paidAfter = baseline + activeSum + amount;
      if (paidAfter > order.totalCents) {
        const balanceDue = Math.max(0, order.totalCents - baseline - activeSum);
        throw serviceError("Payment exceeds remaining balance", {
          status: 409,
          code: "payment_exceeds_balance",
          balanceDue,
        });
      }

      const [created] = await SharedAdminPayment.create(
        [
          {
            org: orgId,
            orderId,
            amount,
            method,
            note,
            recordedBy: actor._id,
          },
        ],
        { session }
      );
      payment = created;
      const paymentsAfter = [...payments, created.toObject ? created.toObject() : created];
      orderDoc = order;
      await syncOrderPaymentState(orderDoc, paymentsAfter, { session });
      const ledger = sumActivePaymentAmounts(paymentsAfter);
      if (orderDoc.ledgerPaymentTotalCents !== ledger) {
        throw new Error("ledger_payment_total_drift");
      }
    });
  } finally {
    await session.endSession();
  }

  const refreshed = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  await persistPaymentEvent(orgId, refreshed || orderDoc, payment, "order.payment_recorded");
  return formatPayment(payment);
}

async function voidOrderPayment(orgId, actor, orderId, paymentId, idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_DELETE);
  const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!order) throw serviceError("Not found", { status: 404, code: "not_found" });

  const payment = await SharedAdminPayment.findOne({ _id: paymentId, org: orgId, orderId });
  if (!payment) throw serviceError("Not found", { status: 404, code: "not_found" });
  await assertPaymentLedgerNotInClosedPeriod(orgId, payment);
  await assertAccountingModulePeriodAllowsPosting(orgId, new Date(), { field: "payment_void" });

  const scopeKey = `${orderId}:${paymentId}`;
  const requestHash = hashRequest([scopeKey, {}]);
  const key = cleanString(idempotencyKey);
  if (key) {
    const replay = await checkIdempotency({
      orgId,
      operation: VOID_OPERATION,
      idempotencyKey: key,
      scopeKey,
      requestHash,
    });
    if (replay) return replay;
  }

  if (payment.voidedAt) {
    const response = formatPayment(payment);
    if (key) {
      await persistIdempotency(orgId, VOID_OPERATION, key, scopeKey, requestHash, response).catch(
        () => {}
      );
    }
    return response;
  }

  if (order.status === "cancelled" || order.paymentStatus === "cancelled") {
    throw serviceError("Order is cancelled", { status: 409, code: "order_cancelled" });
  }

  const payments = await loadOrderPayments(orgId, orderId);
  const paidBefore = recomputeOrderPaymentFields(order, payments).paidTotalCents;
  const paidAfter = paidBefore - payment.amount;
  const refundedTotal = order.refundedTotalCents || 0;
  if (paidAfter < refundedTotal) {
    throw serviceError("Void exceeds refundable balance", {
      status: 409,
      code: "void_exceeds_refundable",
      refundableAmount: Math.max(0, paidBefore - refundedTotal),
    });
  }

  payment.voidedAt = new Date();
  payment.voidedBy = actor._id;
  await payment.save();

  const paymentsAfter = await loadOrderPayments(orgId, orderId);
  await syncOrderPaymentState(order, paymentsAfter);
  await persistPaymentEvent(orgId, order, payment, "order.payment_voided");

  const response = formatPayment(payment);
  if (key) {
    await persistIdempotency(orgId, VOID_OPERATION, key, scopeKey, requestHash, response);
  }
  return response;
}

module.exports = {
  listOrderPaymentsPage,
  createOrderPayment,
  voidOrderPayment,
  formatOrderTotals,
};