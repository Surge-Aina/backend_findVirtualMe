const portfolioService = require("../portfolio.service");
const { isSiteDraftsEnabled } = require("../../../shared/config/siteDrafts");
const {
  errorDetailForLogEmail,
  errorMessageForLogEmail,
} = require("../../../shared/logging/logSafeError");

exports.getPublicPortfolios = async () => {
  try {
    const portfolios = await portfolioService.getPublicPortfolios();
    return portfolios;
  } catch (error) {
    console.log("getPublicPortfolios Error:", errorDetailForLogEmail(error));
    throw error;
  }
};

exports.getMyPortfolio = async (type, id, viewerUserId) => {
  try {
    return portfolioService.getPortfolioForViewer(id, viewerUserId);
  } catch (error) {
    console.log("getMyPortfolio Error:", errorMessageForLogEmail(error));
    throw error;
  }
};

exports.togglePublicPortfolio = async (portfolioId) => {
  try {
    if (isSiteDraftsEnabled()) {
      const result = await portfolioService.toggleVisibility(portfolioId);
      if (!result) return null;
      const doc = await portfolioService.getPortfolio(portfolioId);
      return {
        _id: result._id,
        isPublic: result.visibility === "public",
        portfolioType: doc?.template,
        draftMode: Boolean(result.draft),
      };
    }

    const result = await portfolioService.toggleVisibility(portfolioId);
    if (!result) return null;
    const doc = await portfolioService.getPortfolio(portfolioId);
    return {
      _id: result._id,
      isPublic: result.visibility === "public",
      portfolioType: doc?.template,
    };
  } catch (error) {
    console.error("togglePublicPortfolio Error:", errorMessageForLogEmail(error) || "toggle failed");
    throw error;
  }
};

exports.deletePortfolio = async (portfolioId) => {
  try {
    return portfolioService.deletePortfolio(portfolioId);
  } catch (error) {
    console.error("deletePortfolio Error:", errorMessageForLogEmail(error) || "delete failed");
    throw error;
  }
};