/** When FEATURE_ONBOARDING_ACCOUNT_VALIDATION_ENABLED is exactly "true", onboarding addUser validates before writes. */
function isOnboardingAccountValidationEnabled(env = process.env) {
  return env.FEATURE_ONBOARDING_ACCOUNT_VALIDATION_ENABLED === "true";
}

module.exports = {
  isOnboardingAccountValidationEnabled,
};