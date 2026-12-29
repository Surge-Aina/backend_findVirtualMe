/**
 * When FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED is exactly "true", portfolio and
 * users controller catch blocks log redacted error shapes via safeErrorForLog.
 */
function isSafeErrorLoggingCoreEnabled(env = process.env) {
  return env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED === "true";
}

module.exports = {
  isSafeErrorLoggingCoreEnabled,
};