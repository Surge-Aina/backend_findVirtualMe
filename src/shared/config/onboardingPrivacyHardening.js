/**
 * When FEATURE_ONBOARDING_PRIVACY_HARDENING_ENABLED is exactly "true", MCP site
 * onboarding tool responses are scrubbed and domain route errors use safe logging.
 */
function isOnboardingPrivacyHardeningEnabled(env = process.env) {
  return env.FEATURE_ONBOARDING_PRIVACY_HARDENING_ENABLED === "true";
}

module.exports = {
  isOnboardingPrivacyHardeningEnabled,
};