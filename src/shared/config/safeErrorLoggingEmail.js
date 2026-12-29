/**
 * Scrub email-delivery and public-portfolio log arguments when
 * FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED is exactly "true".
 */
function isSafeErrorLoggingEmailEnabled(env = process.env) {
  return env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED === "true";
}

module.exports = {
  isSafeErrorLoggingEmailEnabled,
};