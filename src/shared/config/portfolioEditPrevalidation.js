/** When FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED is exactly "true", portfolio edits validate before draft writes. */
function isPortfolioEditPrevalidationEnabled(env = process.env) {
  return env.FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED === "true";
}

module.exports = {
  isPortfolioEditPrevalidationEnabled,
};