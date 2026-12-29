/**
 * MCP update_site_profile_section / add_site_profile_section when
 * FEATURE_MCP_PROFILE_SECTION_EDIT_ENABLED is "true" and SITE_DRAFTS_ENABLED.
 */
function isMcpProfileSectionEditEnabled(env = process.env) {
  return env.FEATURE_MCP_PROFILE_SECTION_EDIT_ENABLED === "true";
}

module.exports = {
  isMcpProfileSectionEditEnabled,
};