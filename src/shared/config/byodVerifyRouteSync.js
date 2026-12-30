/** When FEATURE_BYOD_VERIFY_ROUTE_SYNC_ENABLED is exactly "true", sync DomainRoute isActive with BYOD DNS verify results. */
function isByodVerifyRouteSyncEnabled(env = process.env) {
  return env.FEATURE_BYOD_VERIFY_ROUTE_SYNC_ENABLED === "true";
}

module.exports = {
  isByodVerifyRouteSyncEnabled,
};