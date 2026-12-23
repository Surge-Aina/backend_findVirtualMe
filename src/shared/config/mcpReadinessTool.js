/**
 * When FEATURE_MCP_READINESS_TOOL_ENABLED is exactly "true", MCP exposes
 * read-only validate_site_readiness.
 */
function isMcpReadinessToolEnabled(env = process.env) {
  return env.FEATURE_MCP_READINESS_TOOL_ENABLED === "true";
}

module.exports = {
  isMcpReadinessToolEnabled,
};