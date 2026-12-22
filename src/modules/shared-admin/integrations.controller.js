const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const integrationsService = require("./integrations/integrations.service");
const { fromServiceError, sendProblem } = require("./problem");

function teamsUnavailable(res) {
  return sendProblem(res, {
    status: 404,
    title: "Not found",
    detail: "Account teams are not enabled",
    code: "not_found",
  });
}

function readIdempotencyKey(req) {
  const raw = req.get("Idempotency-Key") || req.get("idempotency-key");
  return raw == null ? "" : String(raw).trim();
}

exports.listIntegrations = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.listIntegrationsPage(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.createIntegration = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await integrationsService.createIntegration(
      req.params.orgId,
      req.user,
      req.body || {},
      readIdempotencyKey(req)
    );
    res.status(201).json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getIntegration = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.getIntegration(req.params.orgId, req.user, req.params.integrationId));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Integration not found" });
  }
};

exports.testIntegration = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.testIntegration(req.params.orgId, req.user, req.params.integrationId));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Integration not found" });
  }
};

exports.disconnectIntegration = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(
      await integrationsService.disconnectIntegration(req.params.orgId, req.user, req.params.integrationId)
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Integration not found" });
  }
};

exports.rotateIntegration = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(
      await integrationsService.rotateIntegration(
        req.params.orgId,
        req.user,
        req.params.integrationId,
        req.body || {}
      )
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Integration not found" });
  }
};

exports.listIntegrationLinks = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(
      await integrationsService.listIntegrationLinksPage(
        req.params.orgId,
        req.user,
        req.params.integrationId,
        req.query
      )
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Integration not found" });
  }
};

exports.upsertIntegrationLink = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(
      await integrationsService.upsertIntegrationLink(
        req.params.orgId,
        req.user,
        req.params.integrationId,
        req.params.appId,
        req.body || {}
      )
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Not found" });
  }
};

exports.deleteIntegrationLink = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await integrationsService.deleteIntegrationLink(
      req.params.orgId,
      req.user,
      req.params.integrationId,
      req.params.appId
    );
    res.status(204).send();
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Not found" });
  }
};

exports.listPartnerKeys = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.listPartnerKeysPage(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.createPartnerKey = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await integrationsService.createPartnerKey(req.params.orgId, req.user, req.body || {});
    res.status(201).json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getPartnerKey = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.getPartnerKey(req.params.orgId, req.user, req.params.keyId));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Partner key not found" });
  }
};

exports.revokePartnerKey = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await integrationsService.revokePartnerKey(req.params.orgId, req.user, req.params.keyId);
    res.status(204).send();
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Partner key not found" });
  }
};

exports.listWebhookEventTypes = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.listWebhookEventTypes(req.params.orgId, req.user));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.listWebhookEndpoints = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.listWebhookEndpointsPage(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.createWebhookEndpoint = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await integrationsService.createWebhookEndpoint(req.params.orgId, req.user, req.body || {});
    res.status(201).json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getWebhookEndpoint = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.getWebhookEndpoint(req.params.orgId, req.user, req.params.endpointId));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Webhook endpoint not found" });
  }
};

exports.updateWebhookEndpoint = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(
      await integrationsService.updateWebhookEndpoint(
        req.params.orgId,
        req.user,
        req.params.endpointId,
        req.body || {}
      )
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Webhook endpoint not found" });
  }
};

exports.deleteWebhookEndpoint = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    await integrationsService.deleteWebhookEndpoint(req.params.orgId, req.user, req.params.endpointId);
    res.status(204).send();
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Webhook endpoint not found" });
  }
};

exports.testWebhookEndpoint = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await integrationsService.testWebhookEndpoint(
      req.params.orgId,
      req.user,
      req.params.endpointId
    );
    res.status(202).json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Webhook endpoint not found", req });
  }
};

exports.rotateWebhookEndpointSecret = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(
      await integrationsService.rotateWebhookEndpointSecret(
        req.params.orgId,
        req.user,
        req.params.endpointId,
        req.body || {}
      )
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Webhook endpoint not found", req });
  }
};

exports.listWebhookDeliveries = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.listWebhookDeliveriesPage(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.getWebhookDelivery = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.getWebhookDelivery(req.params.orgId, req.user, req.params.deliveryId));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Webhook delivery not found" });
  }
};

exports.redeliverWebhookDelivery = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await integrationsService.redeliverWebhookDelivery(
      req.params.orgId,
      req.user,
      req.params.deliveryId
    );
    res.status(202).json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Webhook delivery not found" });
  }
};

exports.listInboundEvents = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await integrationsService.listInboundEventsPage(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found" });
  }
};

exports.getInboundEvent = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(
      await integrationsService.getInboundEvent(
        req.params.orgId,
        req.user,
        req.params.provider,
        req.params.eventId
      )
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Inbound event not found" });
  }
};