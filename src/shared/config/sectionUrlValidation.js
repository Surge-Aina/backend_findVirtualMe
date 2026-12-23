/**
 * When FEATURE_SECTION_URL_VALIDATION_ENABLED is exactly "true", dashboard section
 * writes validate known URL fields inside section data.
 */
function isSectionUrlValidationEnabled(env = process.env) {
  return env.FEATURE_SECTION_URL_VALIDATION_ENABLED === "true";
}

module.exports = {
  isSectionUrlValidationEnabled,
};