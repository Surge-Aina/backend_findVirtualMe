const { assertPublicHttpsUrl } = require("../../public-api/webhookUrls");

function blocked(message) {
  const err = new Error(message || "url must be an https URL");
  err.code = "ssrf_blocked";
  err.field = "url";
  return err;
}

/** Shared-admin integrations webhooks: longer URL cap and port 443 only. */
function assertSharedAdminIntegrationWebhookUrl(raw) {
  let normalized;
  try {
    normalized = assertPublicHttpsUrl(raw, { maxLength: 2000 });
  } catch (err) {
    throw err;
  }
  const url = new URL(normalized);
  const port = url.port || "443";
  if (port !== "443") {
    throw blocked("url must use the default https port (443)");
  }
  return normalized;
}

module.exports = {
  assertSharedAdminIntegrationWebhookUrl,
};