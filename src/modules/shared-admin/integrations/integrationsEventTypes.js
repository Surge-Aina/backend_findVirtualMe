const WEBHOOK_EVENT_CATALOG = [
  { type: "app.created", description: "A branded app was created." },
  { type: "app.updated", description: "A branded app was updated." },
  { type: "app.deleted", description: "A branded app was deleted." },
  { type: "app.build.queued", description: "An app build was queued." },
  { type: "app.build.finished", description: "An app build finished successfully." },
  { type: "app.build.failed", description: "An app build failed." },
  { type: "integration.connected", description: "An integration was connected." },
  { type: "integration.disconnected", description: "An integration was disconnected." },
  { type: "enduser.signed_up", description: "An end user signed up in a branded app." },
  { type: "order.created", description: "An order was created." },
  { type: "order.updated", description: "An order was updated." },
  { type: "order.completed", description: "An order was completed." },
  { type: "order.cancelled", description: "An order was cancelled." },
  { type: "order.refunded", description: "A refund was recorded on an order." },
  { type: "order.payment_recorded", description: "A payment was recorded on an order." },
  { type: "order.payment_voided", description: "A payment was voided on an order." },
  { type: "customer.created", description: "A customer record was created." },
  { type: "customer.updated", description: "A customer record was updated." },
  { type: "period.closed", description: "An accounting period was closed." },
  { type: "period.reopened", description: "An accounting period was reopened." },
  { type: "*", description: "All event types." },
];

const EVENT_TYPE_SET = new Set(WEBHOOK_EVENT_CATALOG.map((row) => row.type));

function endpointMatchesEvent(subscribed, eventType) {
  if (!Array.isArray(subscribed) || subscribed.length === 0) return false;
  if (subscribed.includes("*")) return true;
  return subscribed.includes(eventType);
}

module.exports = {
  WEBHOOK_EVENT_CATALOG,
  EVENT_TYPE_SET,
  endpointMatchesEvent,
};