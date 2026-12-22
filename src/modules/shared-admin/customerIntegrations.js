const crypto = require("crypto");
const { emitIntegrationEvent } = require("./integrations/integrationsEventBus");

async function emitCustomerIntegrationEvent(orgId, eventType, { customerId, status, version, changed }) {
  await emitIntegrationEvent(orgId, eventType, {
    customerEventId: crypto.randomUUID(),
    customerId: String(customerId),
    status,
    version,
    changed: changed || [],
  });
}

module.exports = {
  emitCustomerIntegrationEvent,
};