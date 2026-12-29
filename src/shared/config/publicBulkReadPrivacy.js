/**
 * When FEATURE_PUBLIC_BULK_READ_PRIVACY_ENABLED is exactly "true", public handyman
 * list and QR bulk reads apply privacy filters and optional authentication.
 */
function isPublicBulkReadPrivacyEnabled(env = process.env) {
  return env.FEATURE_PUBLIC_BULK_READ_PRIVACY_ENABLED === "true";
}

module.exports = {
  isPublicBulkReadPrivacyEnabled,
};