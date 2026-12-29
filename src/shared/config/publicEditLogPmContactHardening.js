/**
 * When FEATURE_PUBLIC_EDITLOG_PM_CONTACT_HARDENING_ENABLED is exactly "true",
 * portfolio edit-log POST and project-manager contact POST are validated and rate-limited.
 */
function isPublicEditLogPmContactHardeningEnabled(env = process.env) {
  return env.FEATURE_PUBLIC_EDITLOG_PM_CONTACT_HARDENING_ENABLED === "true";
}

module.exports = {
  isPublicEditLogPmContactHardeningEnabled,
};