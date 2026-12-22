/**
 * When FEATURE_VERSION_DIFF_ENABLED is exactly "true", version detail/diff APIs and MCP tools are exposed.
 */
function isFeatureVersionDiffEnabled(env = process.env) {
  return String(env.FEATURE_VERSION_DIFF_ENABLED || "").toLowerCase() === "true";
}

function assertFeatureVersionDiffEnabled() {
  if (!isFeatureVersionDiffEnabled()) {
    const err = new Error("Version diff is not enabled");
    err.status = 404;
    err.code = "FEATURE_VERSION_DIFF_DISABLED";
    throw err;
  }
}

module.exports = {
  isFeatureVersionDiffEnabled,
  assertFeatureVersionDiffEnabled,
};