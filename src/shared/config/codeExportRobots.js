const { isCodeExportEnabled } = require("./featureCodeExport");

/**
 * Includes robots.txt and updated README hosting notes in static ZIP export when
 * FEATURE_CODE_EXPORT_ROBOTS_ENABLED is exactly "true" and code export is on.
 */
function isCodeExportRobotsEnabled(env = process.env) {
  return isCodeExportEnabled(env) && env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED === "true";
}

module.exports = {
  isCodeExportRobotsEnabled,
};