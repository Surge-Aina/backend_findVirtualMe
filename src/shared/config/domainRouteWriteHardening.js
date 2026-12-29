function isDomainRouteWriteHardeningEnabled(env = process.env) {
  return env.FEATURE_DOMAIN_ROUTE_WRITE_HARDENING_ENABLED === "true";
}

module.exports = {
  isDomainRouteWriteHardeningEnabled,
};