const { isCodeExportEnabled } = require("./featureCodeExport");

/**
 * Theme-aware static export CSS is enabled only when code export is on and
 * FEATURE_CODE_EXPORT_THEME_ENABLED is exactly "true".
 */
function isCodeExportThemeEnabled(env = process.env) {
  return (
    isCodeExportEnabled(env) && env.FEATURE_CODE_EXPORT_THEME_ENABLED === "true"
  );
}

module.exports = {
  isCodeExportThemeEnabled,
};