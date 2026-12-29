/**
 * When FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED is exactly "true", BYOD domain
 * attach may resolve portfolio ownership from Portfolio.owner when the legacy user
 * portfolios array does not list the site.
 */
function isByodOwnedPortfolioAttachEnabled(env = process.env) {
  return env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED === "true";
}

module.exports = {
  isByodOwnedPortfolioAttachEnabled,
};