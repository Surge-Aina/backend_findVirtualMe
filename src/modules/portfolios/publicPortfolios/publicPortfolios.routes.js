const express = require("express");
const router = express.Router();

const {
  getPublicPortfolios,
  getPortfolio,
  togglePublicPortfolio,
  deletePortfolio,
} = require("./publicPortfolios.controller");
const { publicPortfolioListRateLimit } = require("../publicPortfolioPrivacy");
const auth = require("../../../shared/middleware/auth");
const optionalAuth = require("../../../shared/middleware/optionalAuth");

// Routes (mounted at /api/portfolios/public)
router.get("/list", publicPortfolioListRateLimit, getPublicPortfolios);
router.get("/:type/:id", optionalAuth, getPortfolio);
router.patch("/:id/toggle", auth, togglePublicPortfolio);
router.delete("/:id", auth, deletePortfolio);

module.exports = router;
