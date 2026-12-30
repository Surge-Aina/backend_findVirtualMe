const mongoose = require("mongoose");
const Portfolio = require("../portfolios/models/Portfolio");
const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const { getDefaultSections } = require("../portfolios/models/templateDefaults");
const { getBlockTypesForTemplate } = require("../portfolios/models/blockTypes");
const { assertNoForbiddenKeysDeep, SectionDataValidationError } = require("../portfolios/sectionDataAllowlist");
const {
  validateProfileSectionPatch,
  PROFILE_SECTION_EDIT_TYPES,
  PROFILE_SECTION_ADD_TYPES,
} = require("../portfolios/profileSectionPatch");
const { assertDashboardSectionUrls } = require("../portfolios/sectionUrlValidation.service");
const { scrubPublicSectionData } = require("../../shared/publicDataScrub");
const {
  mergeTestimonialsPreservingNonPublic,
  publicTestimonialsFromList,
} = require("../../shared/publicTestimonials");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isMcpProfileSectionEditEnabled } = require("../../shared/config/mcpProfileSectionEdit");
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

class ProfileSectionEditError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "ProfileSectionEditError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const editErrors = {
  notFound: () => new ProfileSectionEditError(404, "not_found", "Site not found"),
  sectionNotFound: () => new ProfileSectionEditError(404, "not_found", "Section not found"),
  validation: (message, details) =>
    new ProfileSectionEditError(400, "validation_error", message, details),
};

function mapPortfolioValidationToProfileEdit(err) {
  if (err?.name === "PortfolioValidationError") {
    throw editErrors.validation(err.message || "Invalid sections", {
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
    mapPortfolioValidationToProfileEdit(err);
  }
}

function addSectionDraftUpdateOptions(newSectionId) {
  if (!isMcpAddSectionPrevalidationFixEnabled()) {
    return {};
  }
  return { allowedNewSectionId: newSectionId };
}

const ARRAY_REPLACE_KEYS = new Set(["items", "steps", "tools", "metrics"]);

function assertProfileSectionEditEnabled() {
  if (!isMcpProfileSectionEditEnabled()) {
    throw editErrors.notFound();
  }
  if (!isSiteDraftsEnabled()) {
    throw new ProfileSectionEditError(
      403,
      "DRAFTS_REQUIRED",
      "Site drafts must be enabled for profile section edits"
    );
  }
}

function mapAllowlistError(err) {
  if (err instanceof SectionDataValidationError || err?.name === "PortfolioValidationError") {
    throw editErrors.validation(err.message || "Invalid section fields", err.details || {});
  }
  throw err;
}

function templateAllowsProfileType(template, type) {
  const allowed = getBlockTypesForTemplate(template).map((entry) => entry.type);
  return allowed.includes(type);
}

function defaultDataForType(template, type) {
  const defaults = getDefaultSections(template);
  const match = defaults.find((s) => s.type === type);
  if (!match?.data) return {};
  return JSON.parse(JSON.stringify(match.data));
}

function deepMergeProfileSectionData(sectionType, existing, patch) {
  const base = existing && typeof existing === "object" ? { ...existing } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === "items" && sectionType === "testimonials" && Array.isArray(value)) {
      base.items = mergeTestimonialsPreservingNonPublic(existing?.items, value);
    } else if (ARRAY_REPLACE_KEYS.has(key) && Array.isArray(value)) {
      base[key] = value;
    } else {
      base[key] = value;
    }
  }
  return base;
}

function sectionDataForResponse(sectionType, data) {
  const payload = data && typeof data === "object" ? { ...data } : {};
  if (sectionType === "testimonials" && Array.isArray(payload.items)) {
    payload.items = publicTestimonialsFromList(payload.items);
  }
  return payload;
}

function buildSectionEnvelope(ctx, updated, sectionId, sectionType, sectionData) {
  const saved =
    updated.sections.id(sectionId) ||
    updated.sections.find((s) => String(s._id) === String(sectionId));
  const type = saved?.type || sectionType;
  const data = sectionDataForResponse(type, saved?.data || sectionData || {});
  return {
    siteId: String(ctx.siteId),
    draftMode: true,
    approvalState: updated.approvalState || "pending_owner",
    section: scrubPublicSectionData({
      sectionId: String(saved?._id || sectionId),
      type,
      order: saved?.order ?? 0,
      visible: saved?.visible !== false,
      data,
    }),
  };
}

async function updateSiteProfileSection({ auth, siteId, sectionId, fields, onlySiteId }) {
  assertProfileSectionEditEnabled();
  const ctx = buildMcpDraftWriteContext(auth, siteId);
  await assertMcpOwnedSite({ ownerId: ctx.ownerId, siteId, onlySiteId, errors: editErrors });

  if (!mongoose.isValidObjectId(sectionId)) {
    throw editErrors.validation("Invalid section id", { field: "sectionId" });
  }
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    throw editErrors.validation("fields must be an object", { field: "fields" });
  }

  try {
    assertNoForbiddenKeysDeep(fields);
  } catch (err) {
    mapAllowlistError(err);
  }

  const sections = await portfolioDraftService.getSectionsForMcpValidation(ctx.siteId);
  if (!sections) {
    throw editErrors.notFound();
  }
  const section = sections.find((s) => String(s._id) === String(sectionId));
  if (!section) {
    throw editErrors.sectionNotFound();
  }
  if (!PROFILE_SECTION_EDIT_TYPES.has(section.type)) {
    throw editErrors.validation("Section type cannot be edited with this tool", {
      field: "sectionId",
    });
  }

  let patch;
  try {
    patch = validateProfileSectionPatch(section.type, fields);
  } catch (err) {
    mapAllowlistError(err);
  }

  const merged = deepMergeProfileSectionData(section.type, section.data, patch);
  try {
    assertDashboardSectionUrls(merged, section.type);
  } catch (err) {
    mapAllowlistError(err);
  }

  let validated;
  try {
    validated = portfolioService.validateSectionData(section.type, merged);
  } catch (err) {
    mapAllowlistError(err);
  }

  await ensureMcpDraftAfterValidation(ctx.siteId, ctx.draftSource, portfolioDraftService, editErrors);
  const previousVersionNumber = await maybeSavePreEditVersion(
    ctx,
    portfolioDraftService,
    editErrors
  );
  const updated = await portfolioDraftService.updateDraftSection(ctx.siteId, sectionId, validated);
  if (!updated) {
    throw editErrors.sectionNotFound();
  }
  await portfolioDraftService.applyExternalDraftSource(updated, ctx.draftSource);
  const versionNumber = await recordMcpDraftVersion(ctx, portfolioDraftService);

  const envelope = buildSectionEnvelope(ctx, updated, sectionId, section.type);
  return withMcpVersionFields(envelope, { previousVersionNumber, versionNumber });
}

async function addSiteProfileSection({ auth, siteId, type, position, fields, onlySiteId }) {
  assertProfileSectionEditEnabled();
  const ctx = buildMcpDraftWriteContext(auth, siteId);
  await assertMcpOwnedSite({ ownerId: ctx.ownerId, siteId, onlySiteId, errors: editErrors });

  if (typeof type !== "string" || !type.trim()) {
    throw editErrors.validation("Invalid section type", { field: "type" });
  }
  const blockType = type.trim();
  if (!PROFILE_SECTION_ADD_TYPES.has(blockType)) {
    throw editErrors.validation("Section type cannot be added with this tool", { field: "type" });
  }

  const portfolio = await Portfolio.findById(ctx.siteId).select("template").lean();
  if (!portfolio) {
    throw editErrors.notFound();
  }
  if (!templateAllowsProfileType(portfolio.template, blockType)) {
    throw editErrors.validation("Section type is not supported for this site", { field: "type" });
  }

  const sections = await portfolioDraftService.getSectionsForMcpValidation(ctx.siteId);
  if (!sections) {
    throw editErrors.notFound();
  }

  if (sections.length >= portfolioService.MAX_PORTFOLIO_SECTIONS) {
    throw editErrors.validation("Section limit exceeded", {
      field: "type",
      maxSections: portfolioService.MAX_PORTFOLIO_SECTIONS,
    });
  }

  if (fields === null) {
    throw editErrors.validation("fields must be an object", { field: "fields" });
  }
  if (fields !== undefined) {
    if (typeof fields !== "object" || Array.isArray(fields)) {
      throw editErrors.validation("fields must be an object", { field: "fields" });
    }
  }
  const initialFields =
    fields && typeof fields === "object" && !Array.isArray(fields) ? fields : {};
  try {
    assertNoForbiddenKeysDeep(initialFields);
  } catch (err) {
    mapAllowlistError(err);
  }

  let patch;
  try {
    patch = validateProfileSectionPatch(blockType, initialFields);
  } catch (err) {
    mapAllowlistError(err);
  }

  const baseData = defaultDataForType(portfolio.template, blockType);
  const merged = deepMergeProfileSectionData(blockType, baseData, patch);

  try {
    assertDashboardSectionUrls(merged, blockType);
  } catch (err) {
    mapAllowlistError(err);
  }

  let validated;
  try {
    validated = portfolioService.validateSectionData(blockType, merged);
  } catch (err) {
    mapAllowlistError(err);
  }

  let insertIndex;
  if (position === undefined || position === null) {
    insertIndex = sections.length;
  } else if (!Number.isInteger(position)) {
    throw editErrors.validation("position must be an integer", { field: "position" });
  } else if (position < 0 || position > sections.length) {
    throw editErrors.validation("position is out of range", { field: "position" });
  } else {
    insertIndex = position;
  }

  const newSectionId = new mongoose.Types.ObjectId();
  const working = sections.map((section) => ({
    _id: section._id,
    type: section.type,
    order: section.order ?? 0,
    visible: section.visible !== false,
    data:
      section.data && typeof section.data === "object"
        ? JSON.parse(JSON.stringify(section.data))
        : {},
  }));
  working.splice(insertIndex, 0, {
    _id: newSectionId,
    type: blockType,
    visible: true,
    order: insertIndex,
    data: validated,
  });

  let normalized;
  try {
    normalized = portfolioService.normalizeSections(working, {
      template: portfolio.template,
      allowEmpty: true,
    });
  } catch (err) {
    throw editErrors.validation(err.message || "Invalid sections", { field: "sections" });
  }

  await prevalidateMcpAddSectionsUpdate(ctx.siteId, normalized, newSectionId);
  await ensureMcpDraftAfterValidation(ctx.siteId, ctx.draftSource, portfolioDraftService, editErrors);
  const previousVersionNumber = await maybeSavePreEditVersion(
    ctx,
    portfolioDraftService,
    editErrors
  );
  const updated = await portfolioDraftService.updateDraftPortfolio(
    ctx.siteId,
    { sections: normalized },
    addSectionDraftUpdateOptions(newSectionId)
  );
  if (!updated) {
    throw editErrors.notFound();
  }
  await portfolioDraftService.applyExternalDraftSource(updated, ctx.draftSource);
  const versionNumber = await recordMcpDraftVersion(ctx, portfolioDraftService);

  const envelope = buildSectionEnvelope(ctx, updated, newSectionId, blockType, validated);
  return withMcpVersionFields(envelope, { previousVersionNumber, versionNumber });
}

module.exports = {
  ProfileSectionEditError,
  updateSiteProfileSection,
  addSiteProfileSection,
};