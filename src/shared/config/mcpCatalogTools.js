/**
 * When FEATURE_MCP_CATALOG_TOOLS_ENABLED is exactly "true", MCP exposes
 * read-only catalog helpers (list_themes, list_templates).
 */
function isMcpCatalogToolsEnabled(env = process.env) {
  return env.FEATURE_MCP_CATALOG_TOOLS_ENABLED === "true";
}

module.exports = {
  isMcpCatalogToolsEnabled,
};