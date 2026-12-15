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
} = require("./orderPaymentState");
const {
  formatPayment,
  loadOrderPayments,
  syncOrderPaymentState,
} = require("./ordersPaymentFormat");
const { redactPiiForLog } = require("./sharedAdminPii");

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function idempotencyKeyReused(detail = "Idempotency-Key was already used for a different request") {
  return serviceError(detail, { status: 422, code: "idempotency_key_reused" });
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

async function persistIdempotency(orgId, operation, idempotencyKey, scopeKey, requestHash, responseBody) {
  try {
    await SharedAdminOrderPaymentIdempotency.create({
      org: orgId,
      operation,
      idempotencyKey,
      scopeKey,
      requestHash,
      responseBody: JSON.parse(JSON.stringify(responseBody)),
    });
  } catch (err) {
    if (err.code === 11000) {
      throw idempotencyKeyReused();
    }
    throw err;
  }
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
  return JSON.parse(JSON.stringify(existing.responseBody));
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
  if (body.currency != null) {
    throw serviceError("currency must not be sent on payment create", {
      status: 422,
      code: "unprocessable_entity",
    });
  }
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount <= 0) {
    throw serviceError("amount must be a positive integer in minor units", { status: 400 });
  }
  const method = cleanString(body.method);
  if (!PAYMENT_METHODS.includes(method)) {
    throw serviceError("method must be a supported payment method", { status: 400 });
  }
  const note = cleanString(body.note);
  if (note.length > 500) {
    throw serviceError("note must be at most 500 characters", { status: 400 });
  }

  const requestBody = { amount, method, ...(note ? { note } : {}) };
  const scopeKey = String(orderId);
  const requestHash = hashRequest([scopeKey, requestBody]);
  const replay = await checkIdempotency({
    orgId,
    operation: RECORD_OPERATION,
    idempotencyKey: key,
    scopeKey,
    requestHash,
  });
  if (replay) return replay;

  const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!order) throw serviceError("Not found", { status: 404, code: "not_found" });
  assertRecordAllowed(order);

  const payments = await loadOrderPayments(orgId, orderId);
  const beforePaid = recomputeOrderPaymentFields(order, payments).paidTotalCents;
  const balanceDue = Math.max(0, order.totalCents - beforePaid);
  if (amount > balanceDue) {
    throw serviceError("Payment exceeds remaining balance", {
      status: 409,
      code: "payment_exceeds_balance",
      balanceDue,
    });
  }

  const payment = await SharedAdminPayment.create({
    org: orgId,
    orderId,
    amount,
    method,
    note,
    recordedBy: actor._id,
  });
  payments.push(payment.toObject());
  await syncOrderPaymentState(order, payments);
  await persistPaymentEvent(orgId, order, payment, "order.payment_recorded");

  const response = formatPayment(payment);
  await persistIdempotency(orgId, RECORD_OPERATION, key, scopeKey, requestHash, response);
  return response;
}

async function voidOrderPayment(orgId, actor, orderId, paymentId, idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORDERS_DELETE);
  const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId });
  if (!order) throw serviceError("Not found", { status: 404, code: "not_found" });

  const payment = await SharedAdminPayment.findOne({ _id: paymentId, org: orgId, orderId });
  if (!payment) throw serviceError("Not found", { status: 404, code: "not_found" });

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