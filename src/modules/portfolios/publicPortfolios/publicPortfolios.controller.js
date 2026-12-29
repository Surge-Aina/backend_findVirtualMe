const express = require("express");
const {
  getPublicPortfolios,
  togglePublicPortfolio,
  getMyPortfolio,
  deletePortfolio,
} = require("./publicPortfolios.service");
const User = require("../../../shared/models/User");
const portfolioService = require("../portfolio.service");
const {
  errorDetailForLogEmail,
  errorMessageForLogEmail,
} = require("../../../shared/logging/logSafeError");

async function assertCanMutatePortfolio(req, portfolioId) {
  if (req.user?.role === "admin") return null;
  const userId = req.user?._id || req.user?.id;
  const check = await portfolioService.assertPortfolioOwner(portfolioId, userId);
  if (check.ok) return null;
  return check;
}

// GET all public portfolios
exports.getPublicPortfolios = async (req, res) => {
  try {
    const portfolios = await getPublicPortfolios();
    res.json({ success: true, portfolios });
  } catch (err) {
    console.error("getPublicPortfoliosController Error:", errorDetailForLogEmail(err));
    res.status(500).json({ success: false, error: "Error getting public portfolios" });
  }
};

// GET my portfolio
const { isValidObjectIdParam } = require("../../../shared/validation/objectIdParam");

exports.getPortfolio = async (req, res) => {
  try {
    const { type, id } = req.params;
    if (!isValidObjectIdParam(id)) {
      return res.status(404).json({ error: "Portfolio not found" });
    }
    const viewerId = req.user?._id || req.user?.id;
    const result = await getMyPortfolio(type, id, viewerId);

    if (!result) return res.status(404).json({ error: "Portfolio not found" });

    res.json(result);
  } catch (err) {
    console.log("getPortfolio error: ", errorMessageForLogEmail(err));
    res.status(500).json({ success: false, error: "Error getting my portfolio" });
  }
};

// PATCH toggle portfolio public status by portfolio ID
exports.togglePublicPortfolio = async (req, res) => {
  try {
    const { id } = req.params;
    const denied = await assertCanMutatePortfolio(req, id);
    if (denied) {
      return res.status(denied.status).json({ success: false, message: denied.error });
    }

    const result = await togglePublicPortfolio(id);

    if (!result)
      return res.status(404).json({ success: false, message: "Portfolio not found" });

    res.json({ success: true, portfolio: result });
  } catch (err) {
    console.error("togglePublicPortfolioController Error:", errorDetailForLogEmail(err));
    res.status(500).json({ success: false, error: "Error toggling public portfolio" });
  }
};

exports.deletePortfolio = async (req, res) => {
  try {
    const { id } = req.params;
    const denied = await assertCanMutatePortfolio(req, id);
    if (denied) {
      return res.status(denied.status).json({ success: false, message: denied.error });
    }

    const result = await deletePortfolio(id);

    if (!result)
      return res.status(404).json({ success: false, message: "Portfolio not found" });

    // Remove from user's portfolio list (works for all types including Healthcare)
    await User.findByIdAndUpdate(
      req.user._id,
      { $pull: { portfolios: { portfolioId: id } } },
      { new: true }
    );

    res.json({ success: true, portfolio: result });
  } catch (err) {
    console.error("deletePortfolio Error:", errorDetailForLogEmail(err));
    res.status(500).json({ success: false, error: "Error deleting portfolio" });
  }
};