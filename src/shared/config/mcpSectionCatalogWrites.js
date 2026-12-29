/**
 * When FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED is exactly "true", MCP exposes
 * add_site_section and remove_site_section for template catalog core sections.
 */
function isMcpSectionCatalogWritesEnabled(env = process.env) {
  return env.FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED === "true";
}

module.exports = {
  isMcpSectionCatalogWritesEnabled,
};