/**
 * When FEATURE_SAFE_ERROR_LOGGING_ENABLED is exactly "true", selected controllers
 * log redacted error shapes instead of raw Error objects.
 */
function isSafeErrorLoggingEnabled(env = process.env) {
  return env.FEATURE_SAFE_ERROR_LOGGING_ENABLED === "true";
}

module.exports = {
  isSafeErrorLoggingEnabled,
};