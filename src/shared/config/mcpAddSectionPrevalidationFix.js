/**
 * When FEATURE_MCP_ADD_SECTION_PREVALIDATION_FIX_ENABLED is exactly "true", MCP add-section
 * tools prevalidate draft writes and allow one server-generated section id in sections payloads.
 */
function isMcpAddSectionPrevalidationFixEnabled(env = process.env) {
  return env.FEATURE_MCP_ADD_SECTION_PREVALIDATION_FIX_ENABLED === "true";
}

module.exports = {
  isMcpAddSectionPrevalidationFixEnabled,
};