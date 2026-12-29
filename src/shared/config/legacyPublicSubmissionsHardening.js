/**
 * When FEATURE_LEGACY_PUBLIC_SUBMISSIONS_HARDENING_ENABLED is exactly "true",
 * legacy public POST endpoints validate payloads and rate-limit per IP.
 */
function isLegacyPublicSubmissionsHardeningEnabled(env = process.env) {
  return env.FEATURE_LEGACY_PUBLIC_SUBMISSIONS_HARDENING_ENABLED === "true";
}

module.exports = {
  isLegacyPublicSubmissionsHardeningEnabled,
};