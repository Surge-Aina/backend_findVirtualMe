/**
 * When FEATURE_SAFE_ERROR_LOGGING_EXTENDED_ENABLED is exactly "true", selected
 * legacy controllers log scrubbed error details instead of raw errors.
 */
function isSafeErrorLoggingExtendedEnabled(env = process.env) {
  return env.FEATURE_SAFE_ERROR_LOGGING_EXTENDED_ENABLED === "true";
}

module.exports = {
  isSafeErrorLoggingExtendedEnabled,
};