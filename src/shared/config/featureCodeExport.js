/**
 * When FEATURE_CODE_EXPORT_ENABLED is exactly "true", owners can download static site ZIP exports.
 */
function isCodeExportEnabled(env = process.env) {
  return env.FEATURE_CODE_EXPORT_ENABLED === "true";
}

function assertCodeExportEnabled() {
  if (!isCodeExportEnabled()) {
    const err = new Error("FEATURE_CODE_EXPORT_DISABLED");
    err.status = 404;
    err.code = "FEATURE_CODE_EXPORT_DISABLED";
    throw err;
  }
}

module.exports = {
  isCodeExportEnabled,
  assertCodeExportEnabled,
};