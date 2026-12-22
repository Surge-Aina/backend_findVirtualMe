const mongoose = require("mongoose");
const SharedAdminPayment = require("./models/SharedAdminPayment");
const SharedAdminOrder = require("./models/SharedAdminOrder");
const { recomputeOrderPaymentFields, sumActivePaymentAmounts } = require("./orderPaymentState");

function formatPayment(doc) {
  return {
    id: String(doc._id),
    orderId: String(doc.orderId),
    amount: doc.amount,
    method: doc.method,
    note: doc.note || null,
    recordedBy: String(doc.recordedBy),
    createdAt: doc.createdAt,
    voidedAt: doc.voidedAt || null,
  };
}

function formatOrderPaymentTotals(doc) {
  return {
    subtotal: doc.subtotalCents,
    discountTotal: doc.discountCents ?? 0,
    taxTotal: doc.taxCents ?? 0,
    shippingTotal: doc.shippingCents ?? 0,
    total: doc.totalCents,
    paidTotal: doc.paidTotalCents ?? 0,
    refundedTotal: doc.refundedTotalCents ?? 0,
    refundableAmount: doc.refundableAmountCents ?? 0,
    subtotalCents: doc.subtotalCents,
    taxCents: doc.taxCents ?? 0,
    totalCents: doc.totalCents,
  };
}

function applyPaymentFieldsToOrder(orderDoc, computed) {
  orderDoc.paymentStatus = computed.paymentStatus;
  orderDoc.paidTotalCents = computed.paidTotalCents;
  orderDoc.refundedTotalCents = computed.refundedTotalCents;
  orderDoc.refundableAmountCents = computed.refundableAmountCents;
}

function formatCustomerBlock(doc) {
  const name = [doc.customerFirstName, doc.customerLastName].filter(Boolean).join(" ").trim();
  return {
    customerId: doc.customerId ? String(doc.customerId) : null,
    name: name || null,
    email: doc.customerEmail || null,
    phone: doc.customerPhone || null,
  };
}

function formatOrder(doc) {
  return {
    id: String(doc._id),
    orderNumber: doc.orderNumber,
    status: doc.status,
    currency: doc.currency || "USD",
    lineItems: Array.isArray(doc.lineItems)
      ? doc.lineItems.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          lineTotalCents: item.lineTotalCents,
        }))
      : [],
    subtotalCents: doc.subtotalCents,
    discountCents: doc.discountCents ?? 0,
    taxCents: doc.taxCents ?? 0,
    shippingCents: doc.shippingCents ?? 0,
    totalCents: doc.totalCents,
    paymentStatus: doc.paymentStatus || "notPaid",
    paidTotal: doc.paidTotalCents ?? 0,
    refundedTotal: doc.refundedTotalCents ?? 0,
    refundableAmount: doc.refundableAmountCents ?? 0,
    totals: formatOrderPaymentTotals(doc),
    openedAt: doc.openedAt ?? null,
    cancelledAt: doc.cancelledAt ?? null,
    cancelReason: doc.cancelReason || null,
    customer: formatCustomerBlock(doc),
    customerId: doc.customerId ? String(doc.customerId) : null,
    customerFirstName: doc.customerFirstName || "",
    customerLastName: doc.customerLastName || "",
    customerEmail: doc.customerEmail || "",
    customerPhone: doc.customerPhone || "",
    shippingAddress: doc.shippingAddress || {},
    metadata: doc.metadata ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function loadOrderPayments(orgId, orderId) {
  return SharedAdminPayment.find({ org: orgId, orderId }).sort({ createdAt: 1 }).lean();
}

async function ensureOrderPaymentFields(orderDoc, { persist = true, forRead = false } = {}) {
  const payments = await loadOrderPayments(orderDoc.org, orderDoc._id);
  const computed = recomputeOrderPaymentFields(orderDoc, payments, { forRead: forRead || !persist });
  const needsPersist =
    persist &&
    (orderDoc.paymentStatus !== computed.paymentStatus ||
      orderDoc.paidTotalCents !== computed.paidTotalCents ||
      orderDoc.refundableAmountCents !== computed.refundableAmountCents);
  applyPaymentFieldsToOrder(orderDoc, computed);
  if (needsPersist && typeof orderDoc.save === "function") {
    await orderDoc.save();
  }
  return orderDoc;
}

async function completeOpenOrderInTransaction(orgId, orderId) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const order = await SharedAdminOrder.findOne({
        _id: orderId,
        org: orgId,
        status: "open",
      }).session(session);
      if (!order) {
        const err = new Error("Order cannot be completed from its current status");
        err.status = 409;
        err.code = "illegal_transition";
        throw err;
      }
      const payments = await SharedAdminPayment.find({ org: orgId, orderId })
        .sort({ createdAt: 1 })
        .session(session)
        .lean();
      const computed = recomputeOrderPaymentFields(order, payments);
      const ledger = sumActivePaymentAmounts(payments);
      const activePaymentCount = payments.filter((row) => !row.voidedAt).length;
      const updated = await SharedAdminOrder.updateOne(
        { _id: orderId, org: orgId, status: "open" },
        [
          {
            $set: {
              status: "completed",
              paymentStatus: computed.paymentStatus,
              paidTotalCents: computed.paidTotalCents,
              refundedTotalCents: computed.refundedTotalCents,
              refundableAmountCents: computed.refundableAmountCents,
              ledgerPaymentTotalCents: {
                $max: [{ $ifNull: ["$ledgerPaymentTotalCents", 0] }, ledger],
              },
              activePaymentCount,
            },
          },
        ],
        { session }
      );
      if (!updated.matchedCount) {
        const err = new Error("Order cannot be completed from its current status");
        err.status = 409;
        err.code = "illegal_transition";
        throw err;
      }
    });
  } finally {
    await session.endSession();
  }
}

async function syncOrderPaymentState(orderDoc, payments, { session } = {}) {
  const computed = recomputeOrderPaymentFields(orderDoc, payments);
  const ledger = sumActivePaymentAmounts(payments);
  const activePaymentCount = payments.filter((row) => !row.voidedAt).length;
  const updateOptions = session ? { session } : undefined;
  const $set = {
    paymentStatus: computed.paymentStatus,
    paidTotalCents: computed.paidTotalCents,
    refundedTotalCents: computed.refundedTotalCents,
    refundableAmountCents: computed.refundableAmountCents,
    ledgerPaymentTotalCents: ledger,
    activePaymentCount,
  };
  if (orderDoc.status != null) {
    $set.status = orderDoc.status;
  }
  if (orderDoc.openedAt != null) {
    $set.openedAt = orderDoc.openedAt;
  }
  if (orderDoc.cancelledAt != null) {
    $set.cancelledAt = orderDoc.cancelledAt;
  }
  if (orderDoc.cancelReason !== undefined && orderDoc.cancelReason !== null) {
    $set.cancelReason = orderDoc.cancelReason;
  }
  await SharedAdminOrder.updateOne(
    { _id: orderDoc._id, org: orderDoc.org },
    { $set },
    updateOptions
  );
  applyPaymentFieldsToOrder(orderDoc, computed);
  orderDoc.ledgerPaymentTotalCents = ledger;
  orderDoc.activePaymentCount = activePaymentCount;
  return computed;
}

module.exports = {
  formatPayment,
  formatOrder,
  formatOrderPaymentTotals,
  applyPaymentFieldsToOrder,
  loadOrderPayments,
  ensureOrderPaymentFields,
  syncOrderPaymentState,
  completeOpenOrderInTransaction,
};