/**
 * When FEATURE_MCP_DOMAIN_TOOLS_ENABLED is exactly "true", MCP exposes read-only domain tools.
 */
function isMcpDomainToolsEnabled(env = process.env) {
  return env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED === "true";
}

module.exports = {
  isMcpDomainToolsEnabled,
};