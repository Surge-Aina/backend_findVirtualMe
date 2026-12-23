const { EVENT_CATALOG } = require("./webhookContract");
const { WebhookError, listDeliveries } = require("./webhook.service");

const WEBHOOK_EVENT_DESCRIPTIONS = Object.freeze({
  "lead.captured": "Notifies when a lead is captured from a site contact or intake flow.",
  "form.submitted": "Notifies when a visitor submits a form on a connected site.",
  "site.published": "Notifies when a site is published to its public URL.",
  "business_profile.updated": "Notifies when business profile settings change on a site.",
  "app.installed": "Notifies when a marketplace app is installed on a site.",
  "app.uninstalled": "Notifies when a marketplace app is removed from a site.",
});

const DEFAULT_DELIVERY_LIMIT = 20;
const MIN_DELIVERY_LIMIT = 1;
const MAX_DELIVERY_LIMIT = 50;

function normalizeDeliveryLimit(limit) {
  if (limit === undefined || limit === null) return DEFAULT_DELIVERY_LIMIT;
  if (typeof limit !== "number" || !Number.isInteger(limit)) {
    throw new WebhookError(400, "validation_error", "limit must be an integer between 1 and 50", {
      field: "limit",
    });
  }
  if (limit < MIN_DELIVERY_LIMIT || limit > MAX_DELIVERY_LIMIT) {
    throw new WebhookError(400, "validation_error", "limit must be an integer between 1 and 50", {
      field: "limit",
    });
  }
  return limit;
}

function listWebhookEventTypesForMcp() {
  return {
    events: EVENT_CATALOG.map((type) => ({
      type,
      description: WEBHOOK_EVENT_DESCRIPTIONS[type],
    })),
  };
}

async function listWebhookDeliveriesForMcp({ userId, endpointId, installationId, limit }) {
  const normalizedLimit = normalizeDeliveryLimit(limit);
  const deliveries = await listDeliveries({
    userId,
    endpointId,
    installationId,
    limit: normalizedLimit,
  });
  return deliveries;
}

module.exports = {
  DEFAULT_DELIVERY_LIMIT,
  WEBHOOK_EVENT_DESCRIPTIONS,
  listWebhookEventTypesForMcp,
  listWebhookDeliveriesForMcp,
  normalizeDeliveryLimit,
};