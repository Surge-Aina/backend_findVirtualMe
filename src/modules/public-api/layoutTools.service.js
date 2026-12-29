const mongoose = require("mongoose");
const Portfolio = require("../portfolios/models/Portfolio");
const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isMcpLayoutToolsEnabled } = require("../../shared/config/mcpLayoutTools");
const { maybeSavePreEditVersion, withMcpVersionFields } = require("./mcpDraftWriteHelpers");

class LayoutToolsError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "LayoutToolsError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function assertLayoutToolingEnabled() {
  if (!isMcpLayoutToolsEnabled()) {
    throw new LayoutToolsError(404, "not_found", "Tool not available");
  }
  if (!isSiteDraftsEnabled()) {
    throw new LayoutToolsError(403, "DRAFTS_REQUIRED", "Site drafts must be enabled for layout writes");
  }
}

const layoutBackupErrors = {
  internal: (message) => new LayoutToolsError(500, "internal_error", message),
};

function buildMcpWriteContext(auth, siteId) {
  const authType = auth.authType === "oauth" ? "oauth" : "api_key";
  return {
    ownerId: auth.user._id,
    siteId: String(siteId),
    draftSource: authType === "oauth" ? "ai" : "api",
    fromMcpTool: true,
  };
}

async function assertOwnedSite(ownerId, siteId, onlySiteId) {
  if (onlySiteId && String(siteId) !== String(onlySiteId)) {
    throw new LayoutToolsError(404, "not_found", "Site not found");
  }
  if (!mongoose.isValidObjectId(siteId)) {
    throw new LayoutToolsError(404, "not_found", "Site not found");
  }
  const owned = await portfolioService.assertPortfolioOwner(siteId, ownerId);
  if (!owned.ok) {
    const status = owned.status === 403 ? 404 : owned.status;
    throw new LayoutToolsError(status, "not_found", "Site not found");
  }
}

function draftSectionIds(draft) {
  return (draft?.sections || []).map((s) => String(s._id));
}

function validateFullSectionReorder(sectionIds, expectedIds) {
  if (!Array.isArray(sectionIds)) {
    throw new LayoutToolsError(400, "validation_error", "sectionIds must be an array", {
      field: "sectionIds",
    });
  }
  const expected = expectedIds.map(String);
  const received = sectionIds.map((id) => String(id));

  if (received.length !== expected.length) {
    throw new LayoutToolsError(400, "validation_error", "sectionIds must list every section exactly once", {
      field: "sectionIds",
      expectedCount: expected.length,
      receivedCount: received.length,
    });
  }

  const seen = new Set();
  for (const id of received) {
    if (!mongoose.isValidObjectId(id)) {
      throw new LayoutToolsError(400, "validation_error", "Invalid section id", { field: "sectionIds" });
    }
    if (seen.has(id)) {
      throw new LayoutToolsError(400, "validation_error", "Duplicate section id", { field: "sectionIds" });
    }
    seen.add(id);
  }

  const expectedSet = new Set(expected);
  for (const id of received) {
    if (!expectedSet.has(id)) {
      throw new LayoutToolsError(400, "validation_error", "Unknown section id", { field: "sectionIds" });
    }
  }
}

async function ensureDraftReady(siteId, draftSource) {
  await portfolioDraftService.ensureDraftForSource(siteId, draftSource);
  const ownerDraft = await portfolioDraftService.getOwnerDraft(siteId);
  if (!ownerDraft?.hasDraft) {
    throw new LayoutToolsError(500, "internal_error", "Could not load site draft");
  }
  return ownerDraft.draft;
}

async function recordMcpVersion(ctx) {
  const versionNumber = await portfolioDraftService.recordWriteVersion(ctx.siteId, ctx.ownerId, {
    source: "ai",
  });
  return versionNumber ?? undefined;
}

function listSectionsResponse(draft, template) {
  const ordered = [...(draft.sections || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const siteId = String(draft.portfolioId || draft._id || "");
  return {
    siteId,
    draftMode: true,
    approvalState: draft.approvalState || "pending_owner",
    sections: ordered.map((section) => ({
      sectionId: String(section._id),
      type: section.type,
      order: section.order ?? 0,
      visible: section.visible !== false,
    })),
    template,
  };
}

function findSectionById(sections, sectionId) {
  return (sections || []).find((s) => String(s._id) === String(sectionId));
}

async function reorderSiteSections({ auth, siteId, sectionIds, onlySiteId }) {
  assertLayoutToolingEnabled();
  const ctx = buildMcpWriteContext(auth, siteId);
  await assertOwnedSite(ctx.ownerId, siteId, onlySiteId);

  const sectionsForValidation = await portfolioDraftService.getSectionsForMcpValidation(ctx.siteId);
  if (!sectionsForValidation) {
    throw new LayoutToolsError(404, "not_found", "Site not found");
  }
  validateFullSectionReorder(sectionIds, draftSectionIds({ sections: sectionsForValidation }));

  await ensureDraftReady(ctx.siteId, ctx.draftSource);
  const previousVersionNumber = await maybeSavePreEditVersion(
    ctx,
    portfolioDraftService,
    layoutBackupErrors
  );

  const updated = await portfolioDraftService.reorderDraftSections(
    ctx.siteId,
    sectionIds.map(String)
  );
  if (!updated) {
    throw new LayoutToolsError(404, "not_found", "Site not found");
  }

  await portfolioDraftService.applyExternalDraftSource(updated, ctx.draftSource);
  const versionNumber = await recordMcpVersion(ctx);
  const portfolio = await Portfolio.findById(ctx.siteId).select("template").lean();
  const envelope = listSectionsResponse(updated, portfolio?.template);
  return withMcpVersionFields(envelope, { previousVersionNumber, versionNumber });
}

async function setSectionVisibility({ auth, siteId, sectionId, visible, onlySiteId }) {
  assertLayoutToolingEnabled();
  const ctx = buildMcpWriteContext(auth, siteId);
  await assertOwnedSite(ctx.ownerId, siteId, onlySiteId);

  if (!mongoose.isValidObjectId(sectionId)) {
    throw new LayoutToolsError(400, "validation_error", "Invalid section id", { field: "sectionId" });
  }
  if (typeof visible !== "boolean") {
    throw new LayoutToolsError(400, "validation_error", "visible must be a boolean", { field: "visible" });
  }

  const sectionsForValidation = await portfolioDraftService.getSectionsForMcpValidation(ctx.siteId);
  if (!sectionsForValidation) {
    throw new LayoutToolsError(404, "not_found", "Site not found");
  }
  if (!findSectionById(sectionsForValidation, sectionId)) {
    throw new LayoutToolsError(404, "not_found", "Section not found");
  }

  await ensureDraftReady(ctx.siteId, ctx.draftSource);
  const previousVersionNumber = await maybeSavePreEditVersion(
    ctx,
    portfolioDraftService,
    layoutBackupErrors
  );

  const updated = await portfolioDraftService.setDraftSectionVisibility(
    ctx.siteId,
    sectionId,
    visible
  );
  if (!updated) {
    throw new LayoutToolsError(404, "not_found", "Section not found");
  }

  await portfolioDraftService.applyExternalDraftSource(updated, ctx.draftSource);
  const versionNumber = await recordMcpVersion(ctx);
  const section = updated.sections.id(sectionId) ||
    updated.sections.find((s) => String(s._id) === String(sectionId));
  const portfolio = await Portfolio.findById(ctx.siteId).select("template").lean();
  const envelope = {
    siteId: String(ctx.siteId),
    draftMode: true,
    approvalState: updated.approvalState || "pending_owner",
    section: {
      sectionId: String(section._id),
      type: section.type,
      order: section.order ?? 0,
      visible: section.visible !== false,
    },
    template: portfolio?.template,
  };
  return withMcpVersionFields(envelope, { previousVersionNumber, versionNumber });
}

module.exports = {
  LayoutToolsError,
  reorderSiteSections,
  setSectionVisibility,
};