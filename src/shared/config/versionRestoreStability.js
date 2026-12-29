/**
 * Preserves section Mongo ids on version revert and retains the published
 * version snapshot during pruning when FEATURE_VERSION_RESTORE_STABILITY_ENABLED
 * is exactly "true".
 */
function isVersionRestoreStabilityEnabled(env = process.env) {
  return env.FEATURE_VERSION_RESTORE_STABILITY_ENABLED === "true";
}

module.exports = {
  isVersionRestoreStabilityEnabled,
};