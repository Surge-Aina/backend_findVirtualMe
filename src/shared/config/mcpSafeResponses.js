/**
 * When FEATURE_MCP_SAFE_RESPONSES_ENABLED is exactly "true", MCP version reads and
 * unexpected tool errors are scrubbed before they reach clients or logs.
 */
function isMcpSafeResponsesEnabled(env = process.env) {
  return env.FEATURE_MCP_SAFE_RESPONSES_ENABLED === "true";
}

module.exports = {
  isMcpSafeResponsesEnabled,
};