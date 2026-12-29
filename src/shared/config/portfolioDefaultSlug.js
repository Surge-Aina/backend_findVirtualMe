/**
 * When FEATURE_PORTFOLIO_DEFAULT_SLUG_ENABLED is exactly "true", new portfolios without
 * an explicit slug receive a generated public slug on create.
 */
function isPortfolioDefaultSlugEnabled(env = process.env) {
  return env.FEATURE_PORTFOLIO_DEFAULT_SLUG_ENABLED === "true";
}

module.exports = {
  isPortfolioDefaultSlugEnabled,
};