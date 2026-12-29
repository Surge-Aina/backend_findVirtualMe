/**
 * When FEATURE_MCP_DESIGN_EDIT_ENABLED is exactly "true", MCP exposes draft
 * hero and social-links editing tools.
 */
function isMcpDesignEditEnabled(env = process.env) {
  return env.FEATURE_MCP_DESIGN_EDIT_ENABLED === "true";
}

module.exports = {
  isMcpDesignEditEnabled,
};