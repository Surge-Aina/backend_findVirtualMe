const mongoose = require("mongoose");
const Portfolio = require("../../../portfolios/models/Portfolio");
const { getPortfolioMeta } = require("./domainHelpers");
const { templateToPortfolioType } = require("../../../../shared/utils/templateToPortfolioType");
const { isByodOwnedPortfolioAttachEnabled } = require("../../../../shared/config/byodOwnedPortfolioAttach");

function normalizeLegacyPortfolioId(portfolioId) {
  if (portfolioId == null || portfolioId === "") return null;
  if (Array.isArray(portfolioId)) {
    return portfolioId.length > 0 ? portfolioId[0] : null;
  }
  return portfolioId;
}

function isMalformedPortfolioId(portfolioId) {
  if (portfolioId == null || portfolioId === "") return true;
  if (Array.isArray(portfolioId)) return true;
  if (portfolioId instanceof mongoose.Types.ObjectId) return false;
  if (typeof portfolioId === "object") return true;
  return false;
}

async function resolveOwnedPortfolioMeta(user, portfolioId, { allowOwnedPortfolioLookup = false } = {}) {
  const flagOn = isByodOwnedPortfolioAttachEnabled() && allowOwnedPortfolioLookup;

  if (flagOn && isMalformedPortfolioId(portfolioId)) {
    return null;
  }

  const lookupId = flagOn ? portfolioId : normalizeLegacyPortfolioId(portfolioId);
  if (lookupId == null || lookupId === "") {
    return null;
  }

  const legacy = getPortfolioMeta(user, lookupId);
  if (legacy) {
    return {
      portfolioId: legacy.portfolioId?.toString?.() || String(lookupId),
      portfolioType: legacy.portfolioType,
    };
  }

  if (!flagOn) {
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