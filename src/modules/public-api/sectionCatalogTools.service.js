const mongoose = require("mongoose");
const Portfolio = require("../portfolios/models/Portfolio");
const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const { getDefaultSections } = require("../portfolios/models/templateDefaults");
const { getBlockTypesForTemplate } = require("../portfolios/models/blockTypes");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isPortfolioLegacySectionCompatEnabled } = require("../../shared/config/portfolioLegacySectionCompat");
const { isMcpSectionCatalogWritesEnabled } = require("../../shared/config/mcpSectionCatalogWrites");
const { isMcpAddSectionPrevalidationFixEnabled } = require("../../shared/config/mcpAddSectionPrevalidationFix");
const { isPortfolioEditPrevalidationEnabled } = require("../../shared/config/portfolioEditPrevalidation");
const {
  buildMcpDraftWriteContext,
  assertMcpOwnedSite,
  ensureMcpDraftAfterValidation,
  recordMcpDraftVersion,
  maybeSavePreEditVersion,
  withMcpVersionFields,
} = require("./mcpDraftWriteHelpers");

const CORE_CATALOG_SECTION_TYPES = new Set([
  "hero",
  "summary",
  "stats",
  "services",
  "skills",
  "experience",
  "education",
  "projects",
  "gallery",
  "blog",
  "testimonials",
  "process",
  "contact",
  "hours",
  "seo",
  "socialLinks",
]);

class SectionCatalogToolsError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "SectionCatalogToolsError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const catalogErrors = {
  notFound: () => new SectionCatalogToolsError(404, "not_found", "Site not found"),
  sectionNotFound: () => new SectionCatalogToolsError(404, "not_found", "Section not found"),
  validation: (message, details) =>
    new SectionCatalogToolsError(400, "validation_error", message, details),
  internal: (message) => new SectionCatalogToolsError(500, "internal_error", message),
};

function mapPortfolioValidationToCatalog(err) {
  if (err?.name === "PortfolioValidationError") {
    throw catalogErrors.validation(err.message || "Invalid sections", {
      field: "sections",
      code: err.code,
      ...(err.details && typeof err.details === "object" ? err.details : {}),
    });
  }
  throw err;
}

async function prevalidateMcpAddSectionsUpdate(siteId, sections, newSectionId) {
  if (!isMcpAddSectionPrevalidationFixEnabled() || !isPortfolioEditPrevalidationEnabled()) {
    return;
  }
  try {
    await portfolioDraftService.validatePortfolioMutationInMemory(
      siteId,
      { sections },
      { allowedNewSectionId: newSectionId, mcp: true }
    );
  } catch (err) {
    mapPortfolioValidationToCatalog(err);
  }
}

function addSectionDraftUpdateOptions(newSectionId) {
  if (!isMcpAddSectionPrevalidationFixEnabled()) {
    return {};
  }
  return { allowedNewSectionId: newSectionId };
}

function assertCatalogToolingEnabled() {
  if (!isMcpSectionCatalogWritesEnabled()) {
    throw catalogErrors.notFound();
  }
  if (!isSiteDraftsEnabled()) {
    throw new SectionCatalogToolsError(
      403,
      "DRAFTS_REQUIRED",
      "Site drafts must be enabled for section catalog writes"
    );
  }
}

function templateAllowsCoreType(template, type) {
  if (!CORE_CATALOG_SECTION_TYPES.has(type)) {
    return false;
  }
  const allowed = getBlockTypesForTemplate(template).map((entry) => entry.type);
  return allowed.includes(type);
}

function cloneSectionRow(section) {
  const row = {
    type: section.type,
    order: section.order ?? 0,
    visible: section.visible !== false,
    data: section.data && typeof section.data === "object" ? JSON.parse(JSON.stringify(section.data)) : {},
  };
  if (section._id != null) {
    row._id = section._id;
  }
  return row;
}

function defaultDataForType(template, type) {
  const defaults = getDefaultSections(template);
  const match = defaults.find((s) => s.type === type);
  if (!match?.data) return {};
  return JSON.parse(JSON.stringify(match.data));
}

async function loadTemplateAndSections(siteId) {
  const sections = await portfolioDraftService.getSectionsForMcpValidation(siteId);
  if (sections == null) {
    return null;
  }
  const portfolio = await Portfolio.findById(siteId).select("template").lean();
  if (!portfolio) {
    return null;
  }
  return { template: portfolio.template, sections };
}

function buildSectionsEnvelope(draft, template) {
  const ordered = [...(draft.sections || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return {
    siteId: String(draft.portfolioId),
    draftMode: true,
    approvalState: draft.approvalState || "pending_owner",
    template,
    sections: ordered.map((section) => ({
      sectionId: String(section._id),
      type: section.type,
      order: section.order ?? 0,
      visible: section.visible !== false,
    })),
  };
}

async function addSiteSection({ auth, siteId, type, position, onlySiteId }) {
  assertCatalogToolingEnabled();
  const ctx = buildMcpDraftWriteContext(auth, siteId);
  await assertMcpOwnedSite({ ownerId: ctx.ownerId, siteId, onlySiteId, errors: catalogErrors });

  if (typeof type !== "string" || !type.trim()) {
    throw catalogErrors.validation("Invalid section type", { field: "type" });
  }
  const blockType = type.trim();

  const resolved = await loadTemplateAndSections(ctx.siteId);
  if (!resolved) {
    throw catalogErrors.notFound();
  }

  if (!templateAllowsCoreType(resolved.template, blockType)) {
    throw catalogErrors.validation("Section type is not supported for this site", { field: "type" });
  }

  const working = resolved.sections.map(cloneSectionRow);
  if (working.length >= portfolioService.MAX_PORTFOLIO_SECTIONS) {
    throw catalogErrors.validation("Section limit exceeded", {
      field: "type",
      maxSections: portfolioService.MAX_PORTFOLIO_SECTIONS,
    });
  }

  let insertIndex;
  if (position === undefined || position === null) {
    insertIndex = working.length;
  } else if (!Number.isInteger(position)) {
    throw catalogErrors.validation("position must be an integer", { field: "position" });
  } else if (position < 0 || position > working.length) {
    throw catalogErrors.validation("position is out of range", { field: "position" });
  } else {
    insertIndex = position;
  }

  const newSectionId = new mongoose.Types.ObjectId();
  const newRow = {
    _id: newSectionId,
    type: blockType,
    visible: true,
    data: defaultDataForType(resolved.template, blockType),
    order: insertIndex,
  };
  working.splice(insertIndex, 0, newRow);

  let normalized;
  try {
    normalized = portfolioService.normalizeSections(working, {
      template: resolved.template,
      allowEmpty: true,
      baselineStoredSections: isPortfolioLegacySectionCompatEnabled()
        ? resolved.sections
        : undefined,
    });
  } catch (err) {
    throw catalogErrors.validation(err.message || "Invalid sections", { field: "sections" });
  }

  await prevalidateMcpAddSectionsUpdate(ctx.siteId, normalized, newSectionId);
  await ensureMcpDraftAfterValidation(ctx.siteId, ctx.draftSource, portfolioDraftService, catalogErrors);
  const previousVersionNumber = await maybeSavePreEditVersion(
    ctx,
    portfolioDraftService,
    catalogErrors
  );
  const updated = await portfolioDraftService.updateDraftPortfolio(
    ctx.siteId,
    { sections: normalized },
    addSectionDraftUpdateOptions(newSectionId)
  );
  if (!updated) {
    throw catalogErrors.notFound();
  }

  await portfolioDraftService.applyExternalDraftSource(updated, ctx.draftSource);
  const versionNumber = await recordMcpDraftVersion(ctx, portfolioDraftService);
  const envelope = buildSectionsEnvelope(updated, resolved.template);
  const added = updated.sections.id(newSectionId) ||
    updated.sections.find((s) => String(s._id) === String(newSectionId));
  return withMcpVersionFields(
    {
      ...envelope,
      section: added
        ? {
            sectionId: String(added._id),
            type: added.type,
            order: added.order ?? 0,
            visible: added.visible !== false,
          }
        : { sectionId: String(newSectionId), type: blockType },
    },
    { previousVersionNumber, versionNumber }
  );
}

async function removeSiteSection({ auth, siteId, sectionId, confirm, onlySiteId }) {
  assertCatalogToolingEnabled();
  const ctx = buildMcpDraftWriteContext(auth, siteId);
  await assertMcpOwnedSite({ ownerId: ctx.ownerId, siteId, onlySiteId, errors: catalogErrors });

  if (confirm !== true) {
    throw catalogErrors.validation("Removal requires confirm: true", { field: "confirm" });
  }
  if (!mongoose.isValidObjectId(sectionId)) {
    throw catalogErrors.validation("Invalid section id", { field: "sectionId" });
  }

  const resolved = await loadTemplateAndSections(ctx.siteId);
  if (!resolved) {
    throw catalogErrors.notFound();
  }

  const target = resolved.sections.find((s) => String(s._id) === String(sectionId));
  if (!target) {
    throw catalogErrors.sectionNotFound();
  }
  if (!CORE_CATALOG_SECTION_TYPES.has(target.type)) {
    throw catalogErrors.validation("Section type cannot be removed with this tool", {
      field: "sectionId",
    });
  }

  if (resolved.sections.length <= 1) {
    throw catalogErrors.validation("Cannot remove the last section", { field: "sectionId" });
  }

  const working = resolved.sections
    .filter((s) => String(s._id) !== String(sectionId))
    .map(cloneSectionRow);

  const normalizeRemaining = () => {
    try {
      return portfolioService.normalizeSections(working, {
        template: resolved.template,
        allowEmpty: false,
        baselineStoredSections: isPortfolioLegacySectionCompatEnabled()
          ? resolved.sections
          : undefined,
      });
    } catch (err) {
      throw catalogErrors.validation(err.message || "Invalid sections", { field: "sections" });
    }
  };

  let normalized;
  if (isPortfolioLegacySectionCompatEnabled()) {
    normalized = normalizeRemaining();
  }

  await ensureMcpDraftAfterValidation(ctx.siteId, ctx.draftSource, portfolioDraftService, catalogErrors);

  const previousVersionNumber = await recordMcpDraftVersion(ctx, portfolioDraftService);
  if (previousVersionNumber == null) {
    throw catalogErrors.internal("Could not record version snapshot");
  }

  if (!isPortfolioLegacySectionCompatEnabled()) {
    normalized = normalizeRemaining();
  }

  const updated = await portfolioDraftService.updateDraftPortfolio(ctx.siteId, {
    sections: normalized,
  });
  if (!updated) {
    throw catalogErrors.notFound();
  }

  await portfolioDraftService.applyExternalDraftSource(updated, ctx.draftSource);
  const versionNumber = await recordMcpDraftVersion(ctx, portfolioDraftService);
  const envelope = buildSectionsEnvelope(updated, resolved.template);
  return {
    ...envelope,
    removedSectionId: String(sectionId),
    previousVersionNumber,
    versionNumber,
  };
}

module.exports = {
  SectionCatalogToolsError,
  CORE_CATALOG_SECTION_TYPES,
  addSiteSection,
  removeSiteSection,
};