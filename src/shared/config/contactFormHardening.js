/**
 * When FEATURE_CONTACT_FORM_HARDENING_ENABLED is exactly "true", public contact
 * submissions use strict validation, honeypot handling, and per-IP rate limits.
 */
function isContactFormHardeningEnabled(env = process.env) {
  return env.FEATURE_CONTACT_FORM_HARDENING_ENABLED === "true";
}

module.exports = {
  isContactFormHardeningEnabled,
};