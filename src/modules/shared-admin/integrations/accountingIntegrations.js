const { isSharedAdminIntegrationsModuleEnabled } = require("../../../shared/config/sharedAdminIntegrations");
const { isSharedAdminAccountingModuleEnabled } = require("../../../shared/config/sharedAdminAccounting");
const { emitIntegrationEvent } = require("./integrationsEventBus");
const crypto = require("crypto");

async function emitPeriodLockIntegrationEvent(
  orgId,
  eventType,
  { closedThrough, previousClosedThrough, changedBy }
) {
  if (!isSharedAdminIntegrationsModuleEnabled() || !isSharedAdminAccountingModuleEnabled()) return;
  const data = {
    periodEventId: crypto.randomUUID(),
    closedThrough: closedThrough ?? null,
    previousClosedThrough: previousClosedThrough ?? null,
    changedBy: changedBy != null ? String(changedBy) : null,
  };
  await emitIntegrationEvent(orgId, eventType, data);
}

module.exports = {
  emitPeriodLockIntegrationEvent,
};