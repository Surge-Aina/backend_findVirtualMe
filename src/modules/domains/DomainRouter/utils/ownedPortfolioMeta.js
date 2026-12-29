const mongoose = require("mongoose");
const Portfolio = require("../../../portfolios/models/Portfolio");
const { getPortfolioMeta } = require("./domainHelpers");
const { templateToPortfolioType } = require("../../../../shared/utils/templateToPortfolioType");
const { isByodOwnedPortfolioAttachEnabled } = require("../../../../shared/config/byodOwnedPortfolioAttach");

function isMalformedPortfolioId(portfolioId) {
  if (portfolioId == null || portfolioId === "") return true;
  if (Array.isArray(portfolioId)) return true;
  if (typeof portfolioId === "object") return true;
  return false;
}

async function resolveOwnedPortfolioMeta(user, portfolioId, { allowOwnedPortfolioLookup = false } = {}) {
  if (isMalformedPortfolioId(portfolioId)) {
    return null;
  }

  const legacy = getPortfolioMeta(user, portfolioId);
  if (legacy) {
    return {
      portfolioId: legacy.portfolioId?.toString?.() || String(portfolioId),
      portfolioType: legacy.portfolioType,
    };
  }

  if (!allowOwnedPortfolioLookup || !isByodOwnedPortfolioAttachEnabled()) {
    return null;
  }

  const idString = String(portfolioId).trim();
  if (!mongoose.Types.ObjectId.isValid(idString)) {
    return null;
  }

  const userId = user?._id || user?.id;
  if (!userId) return null;

  const portfolio = await Portfolio.findOne({
    _id: idString,
    owner: userId,
  })
    .select("template")
    .lean();
  if (!portfolio) {
    return null;
  }

  return {
    portfolioId: idString,
    portfolioType: templateToPortfolioType(portfolio.template),
  };
}

module.exports = {
  resolveOwnedPortfolioMeta,
  isMalformedPortfolioId,
};