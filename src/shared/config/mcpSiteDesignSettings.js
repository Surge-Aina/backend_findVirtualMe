/**
 * When FEATURE_MCP_SITE_DESIGN_SETTINGS_ENABLED is exactly "true", MCP exposes
 * get_site_design (sites:read) and, with SITE_DRAFTS_ENABLED, update_site_design.
 */
function isMcpSiteDesignSettingsEnabled(env = process.env) {
  return env.FEATURE_MCP_SITE_DESIGN_SETTINGS_ENABLED === "true";
}

module.exports = {
  isMcpSiteDesignSettingsEnabled,
};