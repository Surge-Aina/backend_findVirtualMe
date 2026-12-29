/**
 * MCP update_site_business_section when FEATURE_MCP_BUSINESS_SECTION_EDIT_ENABLED is "true"
 * and SITE_DRAFTS_ENABLED.
 */
function isMcpBusinessSectionEditEnabled(env = process.env) {
  return env.FEATURE_MCP_BUSINESS_SECTION_EDIT_ENABLED === "true";
}

module.exports = {
  isMcpBusinessSectionEditEnabled,
};