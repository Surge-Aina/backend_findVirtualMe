/**
 * When FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED is exactly "true", public telemetry
 * and legacy handyman inquiries validate input and apply per-IP rate limits.
 */
function isPublicIntakeHardeningEnabled(env = process.env) {
  return env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED === "true";
}

module.exports = {
  isPublicIntakeHardeningEnabled,
};