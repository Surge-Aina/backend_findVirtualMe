const express = require("express");
const router = express.Router();
const ctrl = require("./portfolio.controller");
const { publicPortfolioListRateLimit } = require("./publicPortfolioPrivacy");
const componentCtrl = require("./component.controller");
const auth = require("../../shared/middleware/auth");
const optionalAuth = require("../../shared/middleware/optionalAuth");
const roleCheck = require("../../shared/middleware/roleCheck");

// Public (static paths before param routes)
router.get("/public", publicPortfolioListRateLimit, ctrl.listPublic);
router.get("/block-types", ctrl.getBlockTypes);
router.get("/components", auth, componentCtrl.listComponents);
router.get("/slug/:slug", optionalAuth, ctrl.getBySlug);

// Authenticated (must precede /:id to avoid being captured by the param route)
router.get("/mine", auth, ctrl.getMine);
router.get("/admin", auth, ctrl.listAdmin);
router.post("/", auth, ctrl.create);
router.post("/agent", auth, ctrl.createAgent);
router.post("/agent/generate", auth, ctrl.generateAgentFromPrompt);
router.post("/:id/agent-edit", auth, ctrl.proposeAgentEdit);

// Draft / version history (authenticated; static path segments before /:id)
router.get("/:id/draft", auth, ctrl.getDraft);
router.post("/:id/publish", auth, ctrl.publishDraft);
router.get("/:id/versions", auth, ctrl.listVersions);
router.get("/:id/versions/:versionNumber", auth, ctrl.getVersion);
router.get("/:id/versions/:versionNumber/diff", auth, ctrl.getVersionDiff);
router.post("/:id/versions/:versionNumber/revert", auth, ctrl.revertVersion);

// Public param route
router.get("/:id", optionalAuth, ctrl.getById);
router.patch("/:id", auth, ctrl.update);
router.patch("/:id/sections/:sectionId", auth, ctrl.updateSection);
router.post("/:id/sections", auth, ctrl.addSection);
router.delete("/:id/sections/:sectionId", auth, ctrl.removeSection);
router.patch("/:id/reorder", auth, ctrl.reorderSections);
router.patch("/:id/visibility", auth, ctrl.toggleVisibility);
router.patch("/:id/branding", auth, ctrl.toggleBranding);
router.delete("/:id", auth, ctrl.remove);

module.exports = router;
