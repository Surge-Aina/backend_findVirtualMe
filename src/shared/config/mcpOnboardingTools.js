/**
 * When FEATURE_MCP_ONBOARDING_TOOLS_ENABLED is exactly "true", MCP exposes
 * read-only onboarding helpers (cursor pagination on list_sites, list_versions limit, get_site_status).
 */
function isMcpOnboardingToolsEnabled(env = process.env) {
  return env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED === "true";
}

module.exports = {
  isMcpOnboardingToolsEnabled,
};