const mongoose = require("mongoose");
const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const {
  validateCoreSectionPatch,
  CORE_SECTION_EDIT_TYPES,
  SectionDataValidationError,
  assertNoForbiddenKeysDeep,
} = require("../portfolios/sectionDataAllowlist");
const { assertDashboardSectionUrls } = require("../portfolios/sectionUrlValidation.service");
const { scrubPublicSectionData } = require("../../shared/publicDataScrub");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isMcpCoreSectionEditEnabled } = require("../../shared/config/mcpCoreSectionEdit");
const {
  buildMcpDraftWriteContext,
  assertMcpOwnedSite,
  ensureMcpDraftAfterValidation,
  recordMcpDraftVersion,
  maybeSavePreEditVersion,
  withMcpVersionFields,
} = require("./mcpDraftWriteHelpers");

class CoreSectionEditError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "CoreSectionEditError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const editErrors = {
  notFound: () => new CoreSectionEditError(404, "not_found", "Site not found"),
  sectionNotFound: () => new CoreSectionEditError(404, "not_found", "Section not found"),
  validation: (message, details) =>
    new CoreSectionEditError(400, "validation_error", message, details),
  internal: (message) => new CoreSectionEditError(500, "internal_error", message),
};

function assertCoreSectionEditEnabled() {
  if (!isMcpCoreSectionEditEnabled()) {
    throw editErrors.notFound();
  }
  if (!isSiteDraftsEnabled()) {
    throw new CoreSectionEditError(
      403,
      "DRAFTS_REQUIRED",
      "Site drafts must be enabled for core section edits"
    );
  }
}

function mapAllowlistError(err) {
  if (err instanceof SectionDataValidationError || err?.name === "PortfolioValidationError") {
    throw editErrors.validation(err.message || "Invalid section fields", err.details || {});
  }
  throw err;
}

function deepMergeSectionData(existing, patch) {
  const base = existing && typeof existing === "object" ? { ...existing } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === "items" && Array.isArray(value)) {
      base.items = value;
    } else if (value && typeof value === "object" && !Array.isArray(value) && key === "address") {
      base.address = { ...(base.address || {}), ...value };
    } else {
      base[key] = value;
    }
  }
  return base;
}

async function updateSiteSection({ auth, siteId, sectionId, fields, onlySiteId }) {
  assertCoreSectionEditEnabled();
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
  if (!CORE_SECTION_EDIT_TYPES.has(section.type)) {
    throw editErrors.validation("Section type cannot be edited with this tool", {
      field: "sectionId",
    });
  }

  let patch;
  try {
    patch = validateCoreSectionPatch(section.type, fields);
  } catch (err) {
    mapAllowlistError(err);
  }

  const merged = deepMergeSectionData(section.data, patch);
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

  const saved =
    updated.sections.id(sectionId) ||
    updated.sections.find((s) => String(s._id) === String(sectionId));
  const envelope = {
    siteId: String(ctx.siteId),
    draftMode: true,
    approvalState: updated.approvalState || "pending_owner",
    section: scrubPublicSectionData({
      sectionId: String(saved._id),
      type: saved.type,
      order: saved.order ?? 0,
      visible: saved.visible !== false,
      data: saved.data || {},
    }),
  };
  return withMcpVersionFields(envelope, { previousVersionNumber, versionNumber });
}

module.exports = {
  CoreSectionEditError,
  updateSiteSection,
};