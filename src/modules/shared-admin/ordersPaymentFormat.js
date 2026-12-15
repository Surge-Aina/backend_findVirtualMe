const SharedAdminPayment = require("./models/SharedAdminPayment");
const { recomputeOrderPaymentFields } = require("./orderPaymentState");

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
    subtotalCents: doc.subtotalCents,
    taxCents: doc.taxCents ?? 0,
    totalCents: doc.totalCents,
    paidTotal: doc.paidTotalCents ?? 0,
    refundedTotal: doc.refundedTotalCents ?? 0,
    refundableAmount: doc.refundableAmountCents ?? 0,
  };
}

function applyPaymentFieldsToOrder(orderDoc, computed) {
  orderDoc.paymentStatus = computed.paymentStatus;
  orderDoc.paidTotalCents = computed.paidTotalCents;
  orderDoc.refundedTotalCents = computed.refundedTotalCents;
  orderDoc.refundableAmountCents = computed.refundableAmountCents;
  orderDoc.legacyPaidBaselineCents = computed.legacyPaidBaselineCents;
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
    taxCents: doc.taxCents ?? 0,
    totalCents: doc.totalCents,
    paymentStatus: doc.paymentStatus || "notPaid",
    paidTotal: doc.paidTotalCents ?? 0,
    refundedTotal: doc.refundedTotalCents ?? 0,
    refundableAmount: doc.refundableAmountCents ?? 0,
    totals: formatOrderPaymentTotals(doc),
    customerId: doc.customerId ? String(doc.customerId) : null,
    customerFirstName: doc.customerFirstName || "",
    customerLastName: doc.customerLastName || "",
    customerEmail: doc.customerEmail || "",
    customerPhone: doc.customerPhone || "",
    shippingAddress: doc.shippingAddress || {},
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function loadOrderPayments(orgId, orderId) {
  return SharedAdminPayment.find({ org: orgId, orderId }).sort({ createdAt: 1 }).lean();
}

async function ensureOrderPaymentFields(orderDoc, { persist = true } = {}) {
  const payments = await loadOrderPayments(orderDoc.org, orderDoc._id);
  const computed = recomputeOrderPaymentFields(orderDoc, payments);
  const needsPersist =
    orderDoc.paymentStatus !== computed.paymentStatus ||
    orderDoc.paidTotalCents !== computed.paidTotalCents;
  applyPaymentFieldsToOrder(orderDoc, computed);
  if (persist && needsPersist && typeof orderDoc.save === "function") {
    await orderDoc.save();
  }
  return orderDoc;
}

async function syncOrderPaymentState(orderDoc, payments) {
  const computed = recomputeOrderPaymentFields(orderDoc, payments);
  applyPaymentFieldsToOrder(orderDoc, computed);
  await orderDoc.save();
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
};