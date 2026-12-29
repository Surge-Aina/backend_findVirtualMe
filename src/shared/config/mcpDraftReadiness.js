/**
 * When FEATURE_MCP_DRAFT_READINESS_ENABLED is exactly "true", validate_site_readiness
 * evaluates slug and visibility using draft snapshots and first-publish rules.
 */
function isMcpDraftReadinessEnabled(env = process.env) {
  return env.FEATURE_MCP_DRAFT_READINESS_ENABLED === "true";
}

module.exports = {
  isMcpDraftReadinessEnabled,
};