function isMcpPreEditVersionEnabled(env = process.env) {
  return env.FEATURE_MCP_PRE_EDIT_VERSION_ENABLED === "true";
}

module.exports = {
  isMcpPreEditVersionEnabled,
};