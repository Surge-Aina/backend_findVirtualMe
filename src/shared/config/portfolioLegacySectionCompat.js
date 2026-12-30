const { isPortfolioEditPrevalidationEnabled } = require("./portfolioEditPrevalidation");

/** Both FEATURE_PORTFOLIO_LEGACY_SECTION_COMPAT_ENABLED and prevalidation must be exactly "true". */
function isPortfolioLegacySectionCompatEnabled(env = process.env) {
  return (
    env.FEATURE_PORTFOLIO_LEGACY_SECTION_COMPAT_ENABLED === "true" &&
    isPortfolioEditPrevalidationEnabled(env)
  );
}

module.exports = {
  isPortfolioLegacySectionCompatEnabled,
};