const crypto = require("crypto");
const { isSharedAdminIntegrationsModuleEnabled } = require("../../shared/config/sharedAdminIntegrations");
const SharedAdminCustomerEvent = require("./models/SharedAdminCustomerEvent");

async function emitCustomerIntegrationEvent(orgId, eventType, { customerId, status, version, changedFields }) {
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
      changedFields: changedFields || [],
    },
  });
}

module.exports = {
  emitCustomerIntegrationEvent,
};