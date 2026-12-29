/**
 * When FEATURE_MCP_LAYOUT_TOOLS_ENABLED is exactly "true", MCP exposes draft
 * layout tools (reorder_site_sections, set_section_visibility).
 */
function isMcpLayoutToolsEnabled(env = process.env) {
  return env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED === "true";
}

module.exports = {
  isMcpLayoutToolsEnabled,
};