/**
 * When FEATURE_MCP_CORE_SECTION_EDIT_ENABLED is exactly "true", MCP exposes
 * update_site_section for catalog core section fields by section id.
 */
function isMcpCoreSectionEditEnabled(env = process.env) {
  return env.FEATURE_MCP_CORE_SECTION_EDIT_ENABLED === "true";
}

module.exports = {
  isMcpCoreSectionEditEnabled,
};