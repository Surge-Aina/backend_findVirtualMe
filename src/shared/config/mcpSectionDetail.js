/**
 * When FEATURE_MCP_SECTION_DETAIL_ENABLED is exactly "true", MCP exposes the
 * read-only get_site_section tool.
 */
function isMcpSectionDetailEnabled(env = process.env) {
  return env.FEATURE_MCP_SECTION_DETAIL_ENABLED === "true";
}

module.exports = {
  isMcpSectionDetailEnabled,
};