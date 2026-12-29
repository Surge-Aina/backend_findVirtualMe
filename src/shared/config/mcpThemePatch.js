/**
 * When FEATURE_MCP_THEME_PATCH_ENABLED is exactly "true", MCP exposes update_site_theme.
 */
function isMcpThemePatchEnabled(env = process.env) {
  return env.FEATURE_MCP_THEME_PATCH_ENABLED === "true";
}

module.exports = {
  isMcpThemePatchEnabled,
};