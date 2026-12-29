/**
 * When FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED is exactly "true", MCP update_site_content
 * scans raw content for forbidden keys and site content writes pre-merge on cloned sections.
 */
function isMcpContentPrevalidationEnabled(env = process.env) {
  return env.FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED === "true";
}

module.exports = {
  isMcpContentPrevalidationEnabled,
};
