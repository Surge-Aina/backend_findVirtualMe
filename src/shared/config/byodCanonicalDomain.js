/** When FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED is exactly "true", BYOD uses apex-normalized hostnames consistently. */
function isByodCanonicalDomainEnabled(env = process.env) {
  return env.FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED === "true";
}

module.exports = {
  isByodCanonicalDomainEnabled,
};