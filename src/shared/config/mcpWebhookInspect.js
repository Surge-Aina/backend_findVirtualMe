/**
 * When FEATURE_MCP_WEBHOOK_INSPECT_ENABLED is exactly "true", MCP exposes
 * read-only webhook catalog and delivery metadata tools.
 */
function isMcpWebhookInspectEnabled(env = process.env) {
  return env.FEATURE_MCP_WEBHOOK_INSPECT_ENABLED === "true";
}

module.exports = {
  isMcpWebhookInspectEnabled,
};