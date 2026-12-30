/** When FEATURE_BYOD_READ_STATUS_HARDENING_ENABLED is exactly "true", harden BYOD public lookup and route-only domain reads. */
function isByodReadStatusHardeningEnabled(env = process.env) {
  return env.FEATURE_BYOD_READ_STATUS_HARDENING_ENABLED === "true";
}

module.exports = {
  isByodReadStatusHardeningEnabled,
};