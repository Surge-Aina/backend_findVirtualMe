/**
 * MCP update_site_media_section when FEATURE_MCP_MEDIA_SECTION_EDIT_ENABLED is "true"
 * and SITE_DRAFTS_ENABLED.
 */
function isMcpMediaSectionEditEnabled(env = process.env) {
  return env.FEATURE_MCP_MEDIA_SECTION_EDIT_ENABLED === "true";
}

module.exports = {
  isMcpMediaSectionEditEnabled,
};