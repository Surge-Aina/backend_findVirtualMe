const crypto = require("crypto");
const { isSharedAdminIntegrationsModuleEnabled } = require("../../shared/config/sharedAdminIntegrations");
const SharedAdminCustomerEvent = require("./models/SharedAdminCustomerEvent");

async function emitCustomerIntegrationEvent(orgId, eventType, { customerId, status, version, changed }) {
  if (!isSharedAdminIntegrationsModuleEnabled()) return;
  await SharedAdminCustomerEvent.create({
    org: orgId,
    customerId,
    eventType,
    payload: {
      customerEventId: crypto.randomUUID(),
      customerId: String(customerId),
      status,
      version,
      changed: changed || [],
    },
  });
}

module.exports = {
  emitCustomerIntegrationEvent,
};