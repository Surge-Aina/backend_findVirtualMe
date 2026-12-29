/**
 * When FEATURE_PUBLIC_PORTFOLIO_PRIVACY_ENABLED is exactly "true", anonymous and
 * non-owner public portfolio reads drop hidden sections, scrub section data,
 * strip internal fields, cap public list size, validate list query params, and
 * rate-limit public list routes.
 */
function isPublicPortfolioPrivacyEnabled(env = process.env) {
  return env.FEATURE_PUBLIC_PORTFOLIO_PRIVACY_ENABLED === "true";
}

module.exports = {
  isPublicPortfolioPrivacyEnabled,
};
