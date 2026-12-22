const { isSharedAdminIntegrationsModuleEnabled } = require("../../../shared/config/sharedAdminIntegrations");
const { isSharedAdminAccountingModuleEnabled } = require("../../../shared/config/sharedAdminAccounting");
const { emitIntegrationEvent } = require("./integrationsEventBus");
const crypto = require("crypto");

async function emitPeriodLockIntegrationEvent(orgId, eventType, { closedThrough, previousClosedThrough }) {
  if (!isSharedAdminIntegrationsModuleEnabled() || !isSharedAdminAccountingModuleEnabled()) return;
  const data = {
    periodEventId: crypto.randomUUID(),
    orgId: String(orgId),
    closedThrough: closedThrough ?? null,
    previousClosedThrough: previousClosedThrough ?? null,
  };
  await emitIntegrationEvent(orgId, eventType, data);
}

module.exports = {
  emitPeriodLockIntegrationEvent,
};