/**
 * When FEATURE_CODE_EXPORT_CONTENT_DETAILS_ENABLED is exactly "true", static export
 * includes additional hero, summary, gallery, and contact field rendering.
 */
function isCodeExportContentDetailsEnabled(env = process.env) {
  return env.FEATURE_CODE_EXPORT_CONTENT_DETAILS_ENABLED === "true";
}

module.exports = {
  isCodeExportContentDetailsEnabled,
};