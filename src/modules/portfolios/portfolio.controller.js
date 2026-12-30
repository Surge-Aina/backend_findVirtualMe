const portfolioService = require("./portfolio.service");
const portfolioDraftService = require("./portfolioDraft.service");
const portfolioVersionDiff = require("./portfolioVersionDiff.service");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
<<<<<<< HEAD
const { isSitePublishStateEnabled } = require("../../shared/config/sitePublishState");
=======
const { isPortfolioEditPrevalidationEnabled } = require("../../shared/config/portfolioEditPrevalidation");
>>>>>>> e1bebff (feat(w15-2): validate portfolio settings before draft writes)
const agentPortfolioGenerator = require("./agentPortfolioGenerator.service");
const subscriptionAccess = require("../payments/subscription-access.service");
const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const { isAgentGeneratePlanGateEnabled } = require("../../shared/config/agentGenerate");
const accountsService = require("../account-teams/accounts.service");
const { isSuperAdminUser } = require("../account-teams/superAdmin.service");
const { logCrossAccountSuperAdminEdit } = require("../account-teams/accountAccess.service");
const { isValidObjectIdParam } = require("../../shared/validation/objectIdParam");
const {
  errorDetailForLogCore,
  errorMessageForLogCore,
} = require("../../shared/logging/logSafeError");
const {
  assertPublicListQuery,
  PublicPortfolioQueryError,
} = require("./publicPortfolioPrivacy");

function sendPortfolioError(res, err, fallbackMessage) {
  if (err.code === 11000) {
    const keys = Object.keys(err.keyPattern || {});
    if (keys.length === 1 && keys[0] === "slug") {
      return res.status(400).json({ error: "Slug already taken", code: "DUPLICATE_SLUG" });
    }
    return res.status(409).json({
      error: "A conflicting record already exists",
      code: "DUPLICATE_KEY",
      details: { fields: keys },
    });
  }

  if (err.status) {
    return res.status(err.status).json({
      error: err.message,
      code: err.code,
      details: err.details,
    });
  }

  return res.status(500).json({ error: fallbackMessage });
}

function toAgentBlockList(blocks) {
  return blocks.map(({ type, label, description, templates }) => ({
    type,
    label,
    description,
    templates,
  }));
}

async function denyUnlessOwner(req, res, { action } = {}) {
  const userId = req.user?._id || req.user?.id;
  const isAdmin = portfolioService.isPortfolioAdmin(req.user);
  const check = await portfolioService.assertPortfolioOwner(req.params.id, userId, {
    isAdmin,
    user: req.user,
  });
  if (!check.ok) {
    res.status(check.status).json({ error: check.error });
    return false;
  }
  if (isSuperAdminUser(req.user) && check.isOwner === false) {
    logCrossAccountSuperAdminEdit(
      req.user,
      req.params.id,
      action || `${req.method} ${req.route?.path || req.path}`
    );
  } else if (isAdmin && check.isOwner === false) {
    portfolioService.logAdminPortfolioEdit(
      userId,
      req.params.id,
      action || `${req.method} ${req.route?.path || req.path}`
    );
  }
  return true;
}

exports.create = async (req, res) => {
  try {
    const ownerId = req.user._id || req.user.id;
    const {
      template,
      title,
      slug,
      sections,
      socialLinks,
      visibility,
      hideBranding,
      themeId,
      themeTokens,
      layoutMode,
      pageBannerDefaults,
      navBrand,
      requestedCapability,
      businessName,
    } = req.body;

    if (!template) {
      return res.status(400).json({ error: "template is required" });
    }

    const portfolio = await portfolioService.createPortfolio(ownerId, template, {
      title,
      businessName,
      slug,
      sections,
      socialLinks,
      visibility,
      hideBranding,
      themeId,
      themeTokens,
      layoutMode,
      pageBannerDefaults,
      navBrand,
      requestedCapability,
    });

    res.status(201).json({ success: true, portfolio });
  } catch (err) {
    console.error("portfolio.create error:", errorDetailForLogCore(err));
    return sendPortfolioError(res, err, "Failed to create portfolio");
  }
};

exports.createAgent = async (req, res) => {
  try {
    const ownerId = req.user._id || req.user.id;
    const {
      baseTemplate,
      title,
      slug,
      sections,
      socialLinks,
      visibility,
      hideBranding,
      themeId,
      themeTokens,
      layoutMode,
      requestedCapability,
      generationModel,
      generationVersion,
      generationPromptHash,
      navBrand,
    } = req.body;

    const portfolio = await portfolioService.createAgentPortfolio(ownerId, {
      baseTemplate,
      title,
      slug,
      sections,
      socialLinks,
      visibility,
      hideBranding,
      themeId,
      themeTokens,
      layoutMode,
      requestedCapability,
      generationModel,
      generationVersion,
      generationPromptHash,
      navBrand,
    });

    res.status(201).json({ success: true, portfolio });
  } catch (err) {
    console.error("portfolio.createAgent error:", errorDetailForLogCore(err));
    return sendPortfolioError(res, err, "Failed to create agent portfolio");
  }
};

exports.generateAgentFromPrompt = async (req, res) => {
  try {
    if (isAgentGeneratePlanGateEnabled()) {
      const access = await subscriptionAccess.getAiEditingAccess(req.user || {});
      if (!access.hasAccess) {
        return res.status(403).json({
          error: "AI portfolio editing requires an active paid subscription",
          code: "PREMIUM_REQUIRED",
        });
      }
      if (access.usage?.remaining <= 0) {
        return res.status(429).json({
          error: "You have reached your monthly AI edit limit",
          code: "AI_EDIT_LIMIT_REACHED",
          usage: access.usage,
        });
      }
    }

    const ownerId = req.user._id || req.user.id;
    const result = await agentPortfolioGenerator.generateAgentPortfolioFromPrompt(
      ownerId,
      req.user,
      req.body || {}
    );

    res.status(201).json({
      success: true,
      portfolio: result.portfolio,
      source: result.source,
    });
  } catch (err) {
    console.error("portfolio.generateAgentFromPrompt error:", errorDetailForLogCore(err));
    return sendPortfolioError(res, err, "Failed to generate agent portfolio");
  }
};

exports.proposeAgentEdit = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;

    const access = await subscriptionAccess.getAiEditingAccess(req.user || {});
    if (!access.hasAccess) {
      return res.status(403).json({
        error: "AI portfolio editing requires an active paid subscription",
        code: "PREMIUM_REQUIRED",
      });
    }
    if (access.usage?.remaining <= 0) {
      return res.status(429).json({
        error: "You have reached your monthly AI edit limit",
        code: "AI_EDIT_LIMIT_REACHED",
        usage: access.usage,
      });
    }

    const portfolio = await portfolioService.getPortfolio(req.params.id);
    if (!portfolio) {
      return res.status(404).json({ error: "Portfolio not found" });
    }

    if (portfolio.template !== "agent") {
      return res.status(400).json({
        error: "AI portfolio editing is currently available for AI-generated agent portfolios only",
        code: "AGENT_TEMPLATE_REQUIRED",
      });
    }

    const result = await agentPortfolioGenerator.proposeAgentPortfolioEdit(
      req.user || {},
      portfolio,
      req.body || {}
    );
    const updatedAccess = await subscriptionAccess.consumeAiEditCredit(
      req.user?._id || req.user?.id,
      access
    );

    res.json({
      success: true,
      source: result.source,
      proposal: result.proposal,
      changes: result.changes,
      usage: updatedAccess?.usage || access.usage,
    });
  } catch (err) {
    console.error("portfolio.proposeAgentEdit error:", errorDetailForLogCore(err));
    return sendPortfolioError(res, err, "Failed to generate AI edit proposal");
  }
};

exports.getById = async (req, res) => {
  try {
    if (!isValidObjectIdParam(req.params.id)) {
      return res.status(404).json({ error: "Portfolio not found" });
    }
    const viewerId = req.user?._id || req.user?.id;
    const domainHost = req.get("X-Portfolio-Domain-Host");
    const isAdmin = portfolioService.isPortfolioAdmin(req.user);
    const portfolio = await portfolioService.getPortfolioForViewer(req.params.id, viewerId, {
      domainHost,
      isAdmin,
      user: req.user,
    });
    if (!portfolio) return res.status(404).json({ error: "Portfolio not found" });
    res.json(portfolio);
  } catch (err) {
    console.error("portfolio.getById error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Server error" });
  }
};

exports.getBySlug = async (req, res) => {
  try {
    const viewerId = req.user?._id || req.user?.id;
    const domainHost = req.get("X-Portfolio-Domain-Host");
    const isAdmin = portfolioService.isPortfolioAdmin(req.user);
    const portfolio = await portfolioService.getPortfolioBySlugForViewer(req.params.slug, viewerId, {
      domainHost,
      isAdmin,
      user: req.user,
    });
    if (!portfolio) return res.status(404).json({ error: "Portfolio not found" });
    res.json(portfolio);
  } catch (err) {
    console.error("portfolio.getBySlug error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Server error" });
  }
};

exports.getMine = async (req, res) => {
  try {
    if (isAccountTeamsEnabled()) {
      const accountId = req.get("X-Account-Id") || null;
      if (accountId) {
        const { isValidAccountId } = require("../account-teams/validateAccountId.middleware");
        if (!isValidAccountId(accountId)) {
          return res.status(400).json({ error: "Invalid account id", code: "INVALID_ACCOUNT_ID" });
        }
      }
      const portfolios = await accountsService.getPortfoliosForAccount(req.user, accountId);
      return res.json({ success: true, portfolios });
    }
    const ownerId = req.user._id || req.user.id;
    const portfolios = await portfolioService.getUserPortfolios(ownerId);
    res.json({ success: true, portfolios });
  } catch (err) {
    console.error("portfolio.getMine error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Server error" });
  }
};

exports.listPublic = async (req, res) => {
  try {
    let template;
    try {
      template = assertPublicListQuery(req.query);
    } catch (err) {
      if (err instanceof PublicPortfolioQueryError) {
        return res.status(400).json({ error: "Invalid request" });
      }
      throw err;
    }
    const portfolios = await portfolioService.getPublicPortfolios(template || null);
    res.json({ success: true, portfolios });
  } catch (err) {
    console.error("portfolio.listPublic error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Server error" });
  }
};

exports.listAdmin = async (req, res) => {
  try {
    const isAdmin = portfolioService.isPortfolioAdmin(req.user);
    const isSuper = isAccountTeamsEnabled() && isSuperAdminUser(req.user);
    if (!isAdmin && !isSuper) {
      return res
        .status(403)
        .json({ error: "Access denied. Insufficient permissions." });
    }
    const page = parseInt(req.query.page, 10);
    const limit = parseInt(req.query.limit, 10);
    const result = await portfolioService.listPortfoliosForAdmin({
      page: Number.isFinite(page) ? page : 1,
      limit: Number.isFinite(limit) ? limit : 50,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error("portfolio.listAdmin error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Server error" });
  }
};

exports.update = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const updated = await portfolioService.updatePortfolio(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, portfolio: updated });
  } catch (err) {
    console.error("portfolio.update error:", errorDetailForLogCore(err));
    return sendPortfolioError(res, err, "Failed to update portfolio");
  }
};

exports.updateSection = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const { id, sectionId } = req.params;
    const { data } = req.body;

    if (!data) return res.status(400).json({ error: "data is required" });

    const updated = await portfolioService.updateSection(id, sectionId, data);
    if (!updated) return res.status(404).json({ error: "Portfolio or section not found" });
    res.json({ success: true, portfolio: updated });
  } catch (err) {
    console.error("portfolio.updateSection error:", errorDetailForLogCore(err));
    return sendPortfolioError(res, err, "Failed to update section");
  }
};

exports.addSection = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const { type, data, order } = req.body;

    if (!type) return res.status(400).json({ error: "type is required" });

    const updated = await portfolioService.addSection(req.params.id, type, data, order, {
      requestedCapability: req.body.requestedCapability,
    });
    if (!updated) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, portfolio: updated });
  } catch (err) {
    console.error("portfolio.addSection error:", errorDetailForLogCore(err));
    return sendPortfolioError(res, err, "Failed to add section");
  }
};

exports.removeSection = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const { id, sectionId } = req.params;
    const updated = await portfolioService.removeSection(id, sectionId);
    if (!updated) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, portfolio: updated });
  } catch (err) {
    console.error("portfolio.removeSection error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Failed to remove section" });
  }
};

exports.reorderSections = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const { orderedIds } = req.body;
    if (!Array.isArray(orderedIds)) {
      return res.status(400).json({ error: "orderedIds array is required" });
    }

    const updated = await portfolioService.reorderSections(req.params.id, orderedIds);
    if (!updated) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, portfolio: updated });
  } catch (err) {
    if (isPortfolioEditPrevalidationEnabled() && err?.name === "PortfolioValidationError") {
      return sendPortfolioError(res, err, "Failed to reorder sections");
    }
    console.error("portfolio.reorderSections error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Failed to reorder sections" });
  }
};

exports.toggleVisibility = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const result = await portfolioService.toggleVisibility(req.params.id);
    if (!result) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error("portfolio.toggleVisibility error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Failed to toggle visibility" });
  }
};

exports.toggleBranding = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const result = await portfolioService.toggleBranding(req.params.id);
    if (!result) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, ...result });
  } catch (err) {
    console.error("portfolio.toggleBranding error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Failed to toggle branding" });
  }
};

exports.remove = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    const result = await portfolioService.deletePortfolio(req.params.id);
    if (!result) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, message: "Portfolio deleted" });
  } catch (err) {
    console.error("portfolio.remove error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Failed to delete portfolio" });
  }
};

exports.getDraft = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    if (!isSiteDraftsEnabled()) {
      return res.status(404).json({ error: "Site drafts are not enabled", code: "DRAFTS_DISABLED" });
    }
    const detail = await portfolioDraftService.getOwnerDraft(req.params.id);
    if (!detail) return res.status(404).json({ error: "Portfolio not found" });
    res.json({ success: true, ...detail });
  } catch (err) {
    console.error("portfolio.getDraft error");
    res.status(500).json({ error: "Failed to load draft" });
  }
};

exports.publishDraft = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    if (!isSiteDraftsEnabled()) {
      return res.status(404).json({ error: "Site drafts are not enabled", code: "DRAFTS_DISABLED" });
    }
    const ownerId = req.user._id || req.user.id;
    const result = await portfolioDraftService.publishDraft(req.params.id, ownerId);
    if (!result) return res.status(404).json({ error: "Portfolio not found" });
    res.json({
      success: true,
      versionNumber: result.versionNumber,
      portfolio: result.portfolio,
    });
  } catch (err) {
    console.error("portfolio.publishDraft error:", errorMessageForLogCore(err));
    return sendPortfolioError(res, err, "Failed to publish draft");
  }
};

exports.listVersions = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    if (!isSiteDraftsEnabled()) {
      return res.status(404).json({ error: "Site drafts are not enabled", code: "DRAFTS_DISABLED" });
    }
    const siteId = req.params.id;
    const versions = await portfolioDraftService.listVersions(siteId);
    const payload = { success: true, versions };
    if (isSitePublishStateEnabled()) {
      const state = await portfolioDraftService.getSitePublishState(siteId);
      payload.versions = versions.map((version) => ({
        ...version,
        isPublished:
          state.publishedVersionNumber != null &&
          version.versionNumber === state.publishedVersionNumber,
      }));
      payload.publishedVersionNumber = state.publishedVersionNumber;
      payload.hasUnpublishedChanges = state.hasUnpublishedChanges;
    }
    res.json(payload);
  } catch (err) {
    console.error("portfolio.listVersions error");
    res.status(500).json({ error: "Failed to list versions" });
  }
};

exports.getVersionDiff = async (req, res) => {
  try {
    if (!isSiteDraftsEnabled()) {
      return res.status(404).json({ error: "Site drafts are not enabled", code: "DRAFTS_DISABLED" });
    }
    const ownerId = req.user._id || req.user.id;
    const isAdmin = portfolioService.isPortfolioAdmin(req.user);
    const against = req.query.against || "draft";
    const diff = await portfolioVersionDiff.diffPortfolioVersions({
      ownerId,
      siteId: req.params.id,
      versionNumber: req.params.versionNumber,
      against,
      isAdmin,
    });
    res.json({ success: true, diff });
  } catch (err) {
    if (err?.code === "FEATURE_VERSION_DIFF_DISABLED") {
      return res.status(404).json({ error: err.message, code: err.code });
    }
    if (err instanceof portfolioVersionDiff.VersionDiffError) {
      const status = err.status || 404;
      return res.status(status).json({ error: err.message, code: err.code || "error" });
    }
    console.error("portfolio.getVersionDiff error", errorMessageForLogCore(err));
    res.status(500).json({ error: "Failed to compute version diff" });
  }
};

exports.getVersion = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    if (!isSiteDraftsEnabled()) {
      return res.status(404).json({ error: "Site drafts are not enabled", code: "DRAFTS_DISABLED" });
    }
    const version = await portfolioDraftService.getVersionSnapshot(
      req.params.id,
      req.params.versionNumber
    );
    if (!version) return res.status(404).json({ error: "Version not found" });
    res.json({ success: true, version });
  } catch (err) {
    console.error("portfolio.getVersion error");
    res.status(500).json({ error: "Failed to load version" });
  }
};

exports.revertVersion = async (req, res) => {
  try {
    if (!(await denyUnlessOwner(req, res))) return;
    if (!isSiteDraftsEnabled()) {
      return res.status(404).json({ error: "Site drafts are not enabled", code: "DRAFTS_DISABLED" });
    }
    const ownerId = req.user?._id || req.user?.id;
    const result = await portfolioDraftService.revertVersionToDraft(
      req.params.id,
      req.params.versionNumber,
      ownerId
    );
    if (!result) return res.status(404).json({ error: "Version not found" });
    res.json({ success: true, ...result });
  } catch (err) {
    if (err?.name === "VersionRevertBackupError") {
      return res.status(err.status || 400).json({ error: err.message, code: err.code });
    }
    console.error("portfolio.revertVersion error");
    return sendPortfolioError(res, err, "Failed to revert version");
  }
};

exports.getBlockTypes = async (req, res) => {
  try {
    const { BLOCK_TYPES, getBlockTypesForTemplate } = require("./models/blockTypes");
    const { template, mode } = req.query;

    const isAgentMode = mode === "agent";
    if (template) {
      const blocks = getBlockTypesForTemplate(template);
      return res.json(isAgentMode ? toAgentBlockList(blocks) : blocks);
    }

    if (isAgentMode) {
      return res.json(
        toAgentBlockList(
          Object.entries(BLOCK_TYPES).map(([type, meta]) => ({ type, ...meta }))
        )
      );
    }

    res.json(BLOCK_TYPES);
  } catch (err) {
    console.error("portfolio.getBlockTypes error:", errorDetailForLogCore(err));
    res.status(500).json({ error: "Server error" });
  }
};
