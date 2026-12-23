const User = require("../../shared/models/User");
const Portfolio = require("../portfolios/models/Portfolio");
const {
  FREE_PLAN_MAX_PORTFOLIOS,
  resolvePortfolioLimit,
} = require("../portfolios/planLimits.service");
const { MAX_VERSIONS_PER_SITE } = require("../portfolios/portfolioDraft.service");

async function getAccountLimits(ownerId) {
  const user = await User.findById(ownerId)
    .select("email stripeCustomerId comped compedPlan")
    .lean();

  const { max, plan } = user
    ? await resolvePortfolioLimit(user)
    : { max: FREE_PLAN_MAX_PORTFOLIOS, plan: "free" };

  const portfolioCount = await Portfolio.countDocuments({ owner: ownerId });

  if (max === null) {
    return {
      plan,
      portfolioCount,
      portfolioLimit: null,
      remaining: null,
      canCreateSite: true,
      versionsPerSiteMax: MAX_VERSIONS_PER_SITE,
    };
  }

  const remaining = Math.max(0, max - portfolioCount);
  return {
    plan,
    portfolioCount,
    portfolioLimit: max,
    remaining,
    canCreateSite: remaining > 0,
    versionsPerSiteMax: MAX_VERSIONS_PER_SITE,
  };
}

module.exports = {
  getAccountLimits,
};