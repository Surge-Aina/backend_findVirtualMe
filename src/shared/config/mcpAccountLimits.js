/**
 * When FEATURE_MCP_ACCOUNT_LIMITS_ENABLED is exactly "true", MCP exposes
 * read-only get_account_limits (plan quota, no PII).
 */
function isMcpAccountLimitsEnabled(env = process.env) {
  return env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED === "true";
}

module.exports = {
  isMcpAccountLimitsEnabled,
};