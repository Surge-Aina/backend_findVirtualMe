const { isSharedAdminIntegrationsModuleEnabled } = require("../../../shared/config/sharedAdminIntegrations");
const { isSharedAdminCustomersModuleEnabled } = require("../../../shared/config/sharedAdminCustomers");
const { isSharedAdminOrdersModuleEnabled } = require("../../../shared/config/sharedAdminOrders");
const { isSharedAdminAccountingModuleEnabled } = require("../../../shared/config/sharedAdminAccounting");
const SharedAdminIntegrationOutboxEvent = require("../models/SharedAdminIntegrationOutboxEvent");
const { INTEGRATIONS_API_VERSION } = require("./integrationsConstants");
const { newEnvelopeId } = require("./adminWebhookSignature");
const { logIntegrationEvent } = require("./integrationsPii");
const { fanOutDeliveriesForEnvelope } = require("./integrationsDelivery");

function moduleGateForEventType(eventType) {
  if (eventType.startsWith("customer.")) {
    return isSharedAdminCustomersModuleEnabled();
  }
  if (eventType.startsWith("order.")) {
    return isSharedAdminOrdersModuleEnabled();
  }
  if (eventType.startsWith("period.")) {
    return isSharedAdminAccountingModuleEnabled();
  }
  return true;
}

function buildEnvelope(orgId, eventType, data, appId) {
  const envelopeId = newEnvelopeId();
  const createdAt = new Date().toISOString();
  return {
    id: envelopeId,
    type: eventType,
    createdAt,
    orgId: String(orgId),
    ...(appId ? { appId: String(appId) } : {}),
    data,
    apiVersion: INTEGRATIONS_API_VERSION,
  };
}

async function emitIntegrationEvent(orgId, eventType, data, options = {}) {
  if (!isSharedAdminIntegrationsModuleEnabled()) return null;
  if (!moduleGateForEventType(eventType)) return null;
  const envelope = buildEnvelope(orgId, eventType, data, options.appId);
  const outbox = await SharedAdminIntegrationOutboxEvent.create({
    org: orgId,
    envelopeId: envelope.id,
    eventType,
    envelope,
  });
  logIntegrationEvent({ envelopeId: envelope.id, eventType, orgId: String(orgId) });
  setImmediate(() => {
    fanOutDeliveriesForEnvelope(outbox).catch(() => {
      console.error("integration_fanout_error");
    });
  });
  return envelope;
}

module.exports = {
  emitIntegrationEvent,
  buildEnvelope,
  moduleGateForEventType,
};