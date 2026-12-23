const { isCodeExportEnabled } = require("./featureCodeExport");

/**
 * Section anchors, skip link, and sticky nav in static ZIP export when
 * FEATURE_CODE_EXPORT_NAV_ENABLED is exactly "true" and code export is on.
 */
function isCodeExportNavEnabled(env = process.env) {
  return isCodeExportEnabled(env) && env.FEATURE_CODE_EXPORT_NAV_ENABLED === "true";
}

module.exports = {
  isCodeExportNavEnabled,
};