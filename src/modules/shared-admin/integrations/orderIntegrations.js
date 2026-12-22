const { isSharedAdminIntegrationsModuleEnabled } = require("../../../shared/config/sharedAdminIntegrations");
const { isSharedAdminOrdersModuleEnabled } = require("../../../shared/config/sharedAdminOrders");
const { emitIntegrationEvent } = require("./integrationsEventBus");
const crypto = require("crypto");

function orderTotalsForEvent(doc) {
  return {
    subtotal: doc.subtotalCents,
    discountTotal: doc.discountCents ?? 0,
    taxTotal: doc.taxCents ?? 0,
    shippingTotal: doc.shippingCents ?? 0,
    total: doc.totalCents,
    paidTotal: doc.paidTotalCents ?? 0,
    refundedTotal: doc.refundedTotalCents ?? 0,
    refundableAmount: doc.refundableAmountCents ?? 0,
  };
}

function orderEventData(orderDoc, statusOverride) {
  return {
    orderEventId: crypto.randomUUID(),
    orderId: String(orderDoc._id),
    customerId: orderDoc.customerId ? String(orderDoc.customerId) : null,
    status: statusOverride || orderDoc.status,
    currency: orderDoc.currency || "USD",
    totals: orderTotalsForEvent(orderDoc),
  };
}

async function emitOrderIntegrationEvent(orgId, eventType, orderDoc, statusOverride) {
  if (!isSharedAdminIntegrationsModuleEnabled() || !isSharedAdminOrdersModuleEnabled()) return;
  await emitIntegrationEvent(orgId, eventType, orderEventData(orderDoc, statusOverride));
}

async function emitOrderPaymentIntegrationEvent(orgId, eventType, payload) {
  if (!isSharedAdminIntegrationsModuleEnabled() || !isSharedAdminOrdersModuleEnabled()) return;
  await emitIntegrationEvent(orgId, eventType, payload);
}

module.exports = {
  orderTotalsForEvent,
  orderEventData,
  emitOrderIntegrationEvent,
  emitOrderPaymentIntegrationEvent,
};