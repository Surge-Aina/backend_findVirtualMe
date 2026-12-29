/**
 * When FEATURE_VERSION_REVERT_BACKUP_ENABLED is exactly "true", publish snapshots
 * reflect post-switch visibility and revert saves a recoverable pre-revert version.
 */
function isVersionRevertBackupEnabled(env = process.env) {
  return env.FEATURE_VERSION_REVERT_BACKUP_ENABLED === "true";
}

module.exports = {
  isVersionRevertBackupEnabled,
};