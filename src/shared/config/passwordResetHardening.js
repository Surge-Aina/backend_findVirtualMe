/** When FEATURE_PASSWORD_RESET_HARDENING_ENABLED is exactly "true", harden password reset flows. */
function isPasswordResetHardeningEnabled(env = process.env) {
  return env.FEATURE_PASSWORD_RESET_HARDENING_ENABLED === "true";
}

module.exports = {
  isPasswordResetHardeningEnabled,
};