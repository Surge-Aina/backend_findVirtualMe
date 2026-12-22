const crypto = require("crypto");
const { isSharedAdminIntegrationsModuleEnabled } = require("../../shared/config/sharedAdminIntegrations");
const { isSharedAdminOrdersModuleEnabled } = require("../../shared/config/sharedAdminOrders");
const SharedAdminOrderEvent = require("./models/SharedAdminOrderEvent");
const { redactPiiForLog } = require("./sharedAdminPii");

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

function buildLifecyclePayload(orderDoc, statusOverride) {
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
  const payload = buildLifecyclePayload(orderDoc, statusOverride);
  await SharedAdminOrderEvent.create({
    org: orgId,
    orderId: orderDoc._id,
    eventType,
    payload,
  });
  console.info("shared_admin_order_event", redactPiiForLog({ eventType, payload }));
}

module.exports = {
  orderTotalsForEvent,
  emitOrderIntegrationEvent,
};