const mongoose = require("mongoose");
const Portfolio = require("../portfolios/models/Portfolio");
const PortfolioDraft = require("../portfolios/models/PortfolioDraft");
const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const { isUnifiedTemplate, componentIdForBlockType } = require("../portfolios/models/componentRegistry");
const { BLOCK_TYPES } = require("../portfolios/models/blockTypes");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { toPublicSite } = require("./siteView");
const sitesService = require("./sites.service");
const { PlanLimitError } = require("../portfolios/planLimits.service");
const {
  pickSummaryFields,
  pickHeroFields,
  assertAllowedUrl,
  sanitizeSectionDataAllowlist,
} = require("../portfolios/sectionDataAllowlist");
const {
  assertPublicSlug,
  assertThemeId,
  assertFlatThemeTokens,
} = require("./siteSettingsValidation");
const { assertFeatureVersionDiffEnabled } = require("../../shared/config/featureVersionDiff");
const { isVersionRevertBackupEnabled } = require("../../shared/config/versionRevertBackup");
const { isMcpDraftReadinessEnabled } = require("../../shared/config/mcpDraftReadiness");
const { isMcpSiteDesignSettingsEnabled } = require("../../shared/config/mcpSiteDesignSettings");
const { isMcpContentPrevalidationEnabled } = require("../../shared/config/mcpContentPrevalidation");
const { isMcpPreEditVersionEnabled } = require("../../shared/config/mcpPreEditVersion");
const { isSitePublishStateEnabled } = require("../../shared/config/sitePublishState");
const { isPortfolioEditPrevalidationEnabled } = require("../../shared/config/portfolioEditPrevalidation");
const { applyPortfolioSettingsValidation } = require("../portfolios/portfolioSettingsValidation");
const { withMcpVersionFields } = require("./mcpDraftWriteHelpers");
const {
  computeDraftReadinessContext,
  slugIsValidForReadiness,
  visibilityReadinessCheck,
} = require("./draftReadiness");
const portfolioVersionDiff = require("../portfolios/portfolioVersionDiff.service");

class SiteToolsError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "SiteToolsError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function siteToolsErrorFromPortfolioValidation(err) {
  if (err.code === "DUPLICATE_SLUG" || err.code === "conflict") {
    return new SiteToolsError(409, "conflict", "slug already in use", {
      field: "slug",
      ...(err.details || {}),
    });
  }
  if (err.code === "INVALID_SLUG") {
    return new SiteToolsError(400, "validation_error", err.message, {
      field: "slug",
      code: err.code,
      ...(err.details || {}),
    });
  }
  return new SiteToolsError(err.status || 400, "validation_error", err.message, err.details || {});
}

const CONTENT_KEYS = [
  "summary",
  "about",
  "experience",
  "skills",
  "projects",
  "education",
  "contact",
  "resumeUrl",
];

function templateSupportsSection(template, blockType) {
  const spec = BLOCK_TYPES[blockType];
  if (!spec || !Array.isArray(spec.templates)) return false;
  return spec.templates.includes(template) || template === "agent";
}

function findSection(sections, types) {
  const list = Array.isArray(types) ? types : [types];
  return (sections || []).find((s) => list.includes(s.type)) || null;
}

function extractContentFromSections(sections, template) {
  const summarySection = findSection(sections, "summary");
  const heroSection = findSection(sections, "hero");
  const payload = {
    summary: null,
    about: null,
    experience: null,
    skills: null,
    projects: null,
    education: null,
    contact: null,
    resumeUrl: null,
  };

  if (summarySection) {
    payload.summary = {
      name: summarySection.data?.name ?? "",
      title: summarySection.data?.title ?? "",
      summary: summarySection.data?.summary ?? "",
      bio: summarySection.data?.bio ?? "",
      email: summarySection.data?.email ?? "",
      phone: summarySection.data?.phone ?? "",
      location: summarySection.data?.location ?? "",
    };
    payload.about = summarySection.data?.bio ?? summarySection.data?.summary ?? "";
    payload.resumeUrl = summarySection.data?.resumeUrl ?? "";
  } else if (heroSection) {
    payload.summary = {
      title: heroSection.data?.title ?? heroSection.data?.practiceName ?? "",
      subtitle: heroSection.data?.subtitle ?? heroSection.data?.tagline ?? "",
    };
    payload.about =
      heroSection.data?.description ??
      heroSection.data?.subtitle ??
      heroSection.data?.tagline ??
      "";
  }

  for (const key of ["experience", "skills", "projects", "education", "contact"]) {
    if (!templateSupportsSection(template, key)) {
      payload[key] = null;
      continue;
    }
    const section = findSection(sections, key);
    payload[key] = section ? { ...section.data } : null;
  }

  if (payload.resumeUrl === null && summarySection?.data?.resumeUrl) {
    payload.resumeUrl = summarySection.data.resumeUrl;
  }

  return payload;
}

async function recordMcpWriteVersion(ownerId, siteId, source) {
  if (source !== "mcp") return null;
  return portfolioDraftService.recordWriteVersion(siteId, ownerId, { source: "ai" });
}

async function maybeSavePreEditForMcpWrite(ownerId, siteId, source) {
  if (source !== "mcp" || !isMcpPreEditVersionEnabled()) return undefined;
  try {
    const previousVersionNumber = await portfolioDraftService.savePreEditVersion(siteId, ownerId);
    return previousVersionNumber ?? undefined;
  } catch (_err) {
    throw new SiteToolsError(500, "internal_error", "Unable to save pre-edit backup");
  }
}

async function assertOwnedSite(ownerId, siteId) {
  if (!mongoose.isValidObjectId(siteId)) {
    throw new SiteToolsError(404, "not_found", "Site not found");
  }
  const owned = await portfolioService.assertPortfolioOwner(siteId, ownerId);
  if (!owned.ok) {
    const status = owned.status === 403 ? 404 : owned.status;
    const code = status === 404 ? "not_found" : "forbidden";
    throw new SiteToolsError(status, code, status === 404 ? "Site not found" : owned.error);
  }
}

async function createSite({ ownerId, template, title }) {
  if (!template || typeof template !== "string") {
    throw new SiteToolsError(400, "validation_error", "template is required", { field: "template" });
  }
  if (!isUnifiedTemplate(template)) {
    throw new SiteToolsError(400, "validation_error", "template is not supported", {
      field: "template",
      allowed: ["projectManager", "dataScientist", "agent", "healthcare", "handyman"],
    });
  }
  try {
    const doc = await portfolioService.createPortfolio(ownerId, template, {
      title: typeof title === "string" ? title : "",
      createdBy: "user",
    });
    const domainMap = await sitesService.loadDomains(ownerId, [doc._id]);
    const site = toPublicSite(
      doc.toObject ? doc.toObject() : doc,
      domainMap.get(String(doc._id)) || []
    );
    return {
      site: {
        ...site,
        template,
        content: extractContentFromSections(doc.sections, template),
      },
    };
  } catch (err) {
    if (err instanceof PlanLimitError || err?.code === "PLAN_LIMIT") {
      throw new SiteToolsError(err.status || 402, err.code, err.message, err.details || {});
    }
    if (err?.name === "PortfolioValidationError") {
      throw new SiteToolsError(400, "validation_error", err.message, err.details || {});
    }
    if (err?.code === 11000) {
      throw new SiteToolsError(409, "conflict", "slug already in use");
    }
    throw err;
  }
}

async function getSiteContent({ ownerId, siteId }) {
  await assertOwnedSite(ownerId, siteId);
  const portfolio = await Portfolio.findOne({ _id: siteId, owner: ownerId })
    .select("template sections title slug visibility themeId themeTokens")
    .lean();
  if (!portfolio) throw new SiteToolsError(404, "not_found", "Site not found");

  let sections = portfolio.sections;
  let draftMode = false;
  let approvalState = "approved";
  let meta = portfolio;

  if (isSiteDraftsEnabled()) {
    const draft = await PortfolioDraft.findOne({ portfolioId: siteId }).lean();
    if (draft) {
      sections = draft.sections;
      draftMode = true;
      approvalState = draft.approvalState || "pending_owner";
      meta = { ...portfolio, ...draft, template: portfolio.template };
    }
  }

  return {
    siteId: String(siteId),
    template: portfolio.template,
    title: meta.title || "",
    slug: meta.slug || "",
    visibility: meta.visibility || portfolio.visibility,
    themeId: meta.themeId || "",
    themeTokens: meta.themeTokens || {},
    draftMode,
    approvalState,
    content: extractContentFromSections(sections, portfolio.template),
  };
}

function mergeContentIntoSection(section, key, value, template) {
  if (!section) return null;
  const data = { ...(section.data || {}) };
  if (key === "resumeUrl") {
    if (section.type !== "summary") return section;
    data.resumeUrl = assertAllowedUrl(typeof value === "string" ? value : "", "resumeUrl");
    section.data = portfolioService.validateSectionData(section.type, data);
    return section;
  }
  if (key === "about") {
    if (
      isMcpContentPrevalidationEnabled() &&
      value !== undefined &&
      value !== null &&
      typeof value !== "string"
    ) {
      throw new SiteToolsError(400, "validation_error", "about must be a string", { field: "about" });
    }
    if (section.type === "summary") {
      if (typeof value === "string") data.bio = value;
      section.data = portfolioService.validateSectionData(section.type, data);
      return section;
    }
    if (section.type === "hero") {
      if (typeof value === "string") data.description = value;
      section.data = portfolioService.validateSectionData(section.type, data);
      return section;
    }
    return section;
  }
  if (key === "summary" && section.type === "summary" && value && typeof value === "object") {
    const picked = pickSummaryFields(value);
    for (const [field, fieldValue] of Object.entries(picked)) {
      data[field] = fieldValue;
    }
    section.data = portfolioService.validateSectionData(section.type, data);
    return section;
  }
  if (key === "summary" && section.type === "hero" && value && typeof value === "object") {
    const picked = pickHeroFields(value);
    Object.assign(data, picked);
    section.data = portfolioService.validateSectionData(section.type, data);
    return section;
  }
  if (["experience", "skills", "projects", "education", "contact"].includes(key)) {
    if (section.type !== key) return section;
    if (value === null || value === undefined) return section;
    if (typeof value !== "object") {
      throw new SiteToolsError(400, "validation_error", `${key} must be an object`, { field: key });
    }
    const sanitized = sanitizeSectionDataAllowlist(section.type, value);
    Object.assign(data, sanitized);
    section.data = portfolioService.validateSectionData(section.type, data);
    return section;
  }
  return section;
}

function applyContentKeysToDraft(draft, content, template) {
  for (const key of Object.keys(content)) {
    if (content[key] === undefined) continue;
    if (key === "resumeUrl") {
      const summary = findSection(draft.sections, "summary");
      if (!summary) {
        throw new SiteToolsError(400, "validation_error", "resumeUrl is not supported for this template", {
          field: "resumeUrl",
        });
      }
      mergeContentIntoSection(summary, key, content[key], template);
      continue;
    }
    if (key === "about") {
      const target = findSection(draft.sections, ["summary", "hero"]);
      if (!target) {
        throw new SiteToolsError(400, "validation_error", "about is not supported for this template", {
          field: "about",
        });
      }
      mergeContentIntoSection(target, key, content[key], template);
      continue;
    }
    if (key === "summary") {
      const target = findSection(draft.sections, ["summary", "hero"]);
      if (!target) {
        throw new SiteToolsError(400, "validation_error", "summary is not supported for this template", {
          field: "summary",
        });
      }
      mergeContentIntoSection(target, key, content[key], template);
      continue;
    }
    if (!templateSupportsSection(template, key)) {
      throw new SiteToolsError(400, "validation_error", `${key} is not supported for this template`, {
        field: key,
      });
    }
    const section = findSection(draft.sections, key);
    if (!section) {
      throw new SiteToolsError(400, "validation_error", `${key} section is missing on this site`, { field: key });
    }
    mergeContentIntoSection(section, key, content[key], template);
  }
}

async function updateSiteContent({ ownerId, siteId, content, source = "api" }) {
  await assertOwnedSite(ownerId, siteId);
  if (!content || typeof content !== "object" || Array.isArray(content)) {
    throw new SiteToolsError(400, "validation_error", "content must be an object", { field: "content" });
  }

  const unknown = Object.keys(content).filter((k) => !CONTENT_KEYS.includes(k));
  if (unknown.length > 0) {
    throw new SiteToolsError(400, "validation_error", "Unknown content keys", { fields: unknown });
  }

  const portfolio = await Portfolio.findById(siteId).select("template");
  if (!portfolio) throw new SiteToolsError(404, "not_found", "Site not found");

  const draftSource = source === "mcp" ? "ai" : "api";
  const draftsEnabled = isSiteDraftsEnabled();

  if (isMcpContentPrevalidationEnabled()) {
    const published = await Portfolio.findById(siteId).select("sections").lean();
    let sectionsForValidation;
    if (draftsEnabled) {
      const existingDraft = await PortfolioDraft.findOne({ portfolioId: siteId }).lean();
      sectionsForValidation = existingDraft?.sections ?? published?.sections ?? [];
    } else {
      sectionsForValidation = published?.sections ?? [];
    }
    const { prevalidateSiteContentUpdate } = require("./contentPrevalidation");
    try {
      prevalidateSiteContentUpdate({
        template: portfolio.template,
        sections: sectionsForValidation,
        content,
      });
    } catch (err) {
      if (err?.name === "PortfolioValidationError") {
        throw new SiteToolsError(400, "validation_error", err.message, err.details || {});
      }
      throw err;
    }
  }

  if (draftsEnabled) {
    const validateBeforeDraftCreate =
      source === "mcp" && isMcpPreEditVersionEnabled() && !isMcpContentPrevalidationEnabled();
    if (validateBeforeDraftCreate) {
      const publishedSectionsDoc = await Portfolio.findById(siteId).select("sections").lean();
      const existingDraftLean = await PortfolioDraft.findOne({ portfolioId: siteId }).lean();
      const sectionsForApplyValidation =
        existingDraftLean?.sections ?? publishedSectionsDoc?.sections ?? [];
      const validationDraft = {
        sections: JSON.parse(JSON.stringify(sectionsForApplyValidation)),
      };
      applyContentKeysToDraft(validationDraft, content, portfolio.template);
    }

    await portfolioDraftService.ensureDraftForSource(siteId, draftSource);
    const draft = await PortfolioDraft.findOne({ portfolioId: siteId });
    if (!draft) throw new SiteToolsError(500, "internal_error", "Could not load site draft");

    const previousVersionNumber = await maybeSavePreEditForMcpWrite(ownerId, siteId, source);

    applyContentKeysToDraft(draft, content, portfolio.template);

    draft.approvalState = "pending_owner";
    draft.source = draftSource;
    await draft.save();
    const versionNumber = await recordMcpWriteVersion(ownerId, siteId, source);
    const view = await getSiteContent({ ownerId, siteId });
    return withMcpVersionFields(view, { previousVersionNumber, versionNumber });
  }

  for (const key of Object.keys(content)) {
    if (content[key] === undefined) continue;
    if (key === "resumeUrl" || key === "about" || key === "summary") {
      const full = await Portfolio.findById(siteId);
      const target = findSection(full.sections, key === "resumeUrl" || key === "about" ? ["summary", "hero"] : ["summary", "hero"]);
      if (!target) {
        throw new SiteToolsError(400, "validation_error", `${key} is not supported for this template`, { field: key });
      }
      const sectionId = target._id.toString();
      const updatedData = mergeContentIntoSection(
        { type: target.type, data: { ...target.data } },
        key,
        content[key],
        portfolio.template
      );
      await portfolioService.updateSection(siteId, sectionId, updatedData.data);
      continue;
    }
    if (!templateSupportsSection(portfolio.template, key)) {
      throw new SiteToolsError(400, "validation_error", `${key} is not supported for this template`, { field: key });
    }
    const full = await Portfolio.findById(siteId);
    const section = findSection(full.sections, key);
    if (!section) {
      throw new SiteToolsError(400, "validation_error", `${key} section is missing on this site`, { field: key });
    }
    const merged = mergeContentIntoSection(
      { type: section.type, data: { ...section.data } },
      key,
      content[key],
      portfolio.template
    );
    await portfolioService.updateSection(siteId, section._id.toString(), merged.data);
  }

  const versionNumber = await recordMcpWriteVersion(ownerId, siteId, source);
  const view = await getSiteContent({ ownerId, siteId });
  return versionNumber ? { ...view, versionNumber } : view;
}

async function updateSiteSettings({ ownerId, siteId, settings, source = "api" }) {
  await assertOwnedSite(ownerId, siteId);
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new SiteToolsError(400, "validation_error", "settings must be an object", { field: "settings" });
  }

  const allowed = ["title", "slug", "visibility", "themeId", "themeTokens"];
  const unknown = Object.keys(settings).filter((k) => !allowed.includes(k));
  if (unknown.length) {
    throw new SiteToolsError(400, "validation_error", "Unknown settings keys", { fields: unknown });
  }

  if (!isPortfolioEditPrevalidationEnabled() && settings.slug !== undefined) {
    try {
      settings.slug = assertPublicSlug(settings.slug);
    } catch (err) {
      throw new SiteToolsError(400, "validation_error", err.message || "Invalid slug", {
        field: "slug",
        code: err.code,
      });
    }
    const clash = await Portfolio.findOne({ slug: settings.slug, _id: { $ne: siteId } })
      .select("_id owner")
      .lean();
    if (clash) {
      throw new SiteToolsError(409, "conflict", "slug already in use", { field: "slug" });
    }
  }

  if (settings.themeId !== undefined) {
    try {
      settings.themeId = assertThemeId(settings.themeId);
    } catch (err) {
      throw new SiteToolsError(400, "validation_error", err.message, { field: "themeId", code: err.code });
    }
  }

  if (settings.themeTokens !== undefined) {
    try {
      settings.themeTokens = assertFlatThemeTokens(settings.themeTokens);
    } catch (err) {
      throw new SiteToolsError(400, "validation_error", err.message, {
        field: "themeTokens",
        code: err.code,
      });
    }
  }

  if (settings.visibility !== undefined && !["public", "private"].includes(settings.visibility)) {
    throw new SiteToolsError(400, "validation_error", "visibility must be public or private", {
      field: "visibility",
    });
  }

  if (isPortfolioEditPrevalidationEnabled()) {
    try {
      const baseline = await portfolioDraftService.getBaselinePortfolioDoc(siteId);
      const validated = await applyPortfolioSettingsValidation(siteId, settings, baseline, {
        mcp: source === "mcp",
      });
      for (const key of Object.keys(settings)) delete settings[key];
      Object.assign(settings, validated);
      const publishedTemplate = await Portfolio.findById(siteId).select("template").lean();
      if (publishedTemplate?.template) {
        await portfolioDraftService.validateMutationBeforeDraft(
          siteId,
          settings,
          publishedTemplate.template
        );
      }
    } catch (err) {
      if (err?.name === "PortfolioValidationError") {
        throw siteToolsErrorFromPortfolioValidation(err);
      }
      throw err;
    }
  }

  const draftSource = source === "mcp" ? "ai" : "api";
  if (isSiteDraftsEnabled()) {
    await portfolioDraftService.ensureDraftForSource(siteId, draftSource);
  }

  const previousVersionNumber =
    source === "mcp" && isSiteDraftsEnabled()
      ? await maybeSavePreEditForMcpWrite(ownerId, siteId, source)
      : undefined;

  try {
    await portfolioService.updatePortfolio(siteId, settings, { mcp: source === "mcp" });
  } catch (err) {
    if (isPortfolioEditPrevalidationEnabled() && err?.name === "PortfolioValidationError") {
      throw siteToolsErrorFromPortfolioValidation(err);
    }
    if (err?.code === 11000) {
      throw new SiteToolsError(409, "conflict", "slug already in use", { field: "slug" });
    }
    throw err;
  }

  const versionNumber = await recordMcpWriteVersion(ownerId, siteId, source);
  const view = await getSiteContent({ ownerId, siteId });
  return withMcpVersionFields(view, { previousVersionNumber, versionNumber });
}

async function submitForPublish({ ownerId, siteId, source = "api" }) {
  await assertOwnedSite(ownerId, siteId);
  if (!isSiteDraftsEnabled()) {
    return {
      siteId: String(siteId),
      submitted: false,
      draftMode: false,
      approvalState: "not_required",
      message: "Site drafts are disabled; changes apply directly to the live site.",
    };
  }
  const draftSource = source === "mcp" ? "ai" : "api";
  await portfolioDraftService.ensureDraftForSource(siteId, draftSource);
  const draft = await PortfolioDraft.findOne({ portfolioId: siteId });
  if (!draft) throw new SiteToolsError(500, "internal_error", "Could not load site draft");
  draft.approvalState = "pending_owner";
  draft.source = draftSource;
  await draft.save();
  return {
    siteId: String(siteId),
    submitted: true,
    draftMode: true,
    approvalState: draft.approvalState,
  };
}

async function listSiteVersions({ ownerId, siteId, limit }) {
  await assertOwnedSite(ownerId, siteId);
  let versions = await portfolioDraftService.listVersions(siteId);
  if (limit !== undefined && limit !== null) {
    const parsed = Number(limit);
    if (!Number.isFinite(parsed) || parsed < 1) {
      throw new SiteToolsError(400, "validation_error", "limit must be a positive integer", {
        field: "limit",
      });
    }
    const capped = Math.min(Math.floor(parsed), 100);
    versions = versions.slice(0, capped);
  }
  const response = {
    siteId: String(siteId),
    versions,
  };
  if (isSitePublishStateEnabled()) {
    const state = await portfolioDraftService.getSitePublishState(siteId);
    response.versions = versions.map((version) => ({
      ...version,
      isPublished:
        state.publishedVersionNumber != null &&
        version.versionNumber === state.publishedVersionNumber,
    }));
    response.publishedVersionNumber = state.publishedVersionNumber;
    response.hasUnpublishedChanges = state.hasUnpublishedChanges;
  }
  return response;
}

function sectionListTitle(section) {
  const data = section?.data && typeof section.data === "object" ? section.data : {};
  if (typeof data.editorDisplayLabel === "string" && data.editorDisplayLabel.trim()) {
    return data.editorDisplayLabel.trim().slice(0, 120);
  }
  if (typeof data.sectionTitle === "string" && data.sectionTitle.trim()) {
    return data.sectionTitle.trim().slice(0, 120);
  }
  if (typeof data.title === "string" && data.title.trim()) {
    return data.title.trim().slice(0, 120);
  }
  const spec = BLOCK_TYPES[section?.type];
  return spec?.label ?? null;
}

async function listSiteSections({ ownerId, siteId, onlySiteId }) {
  if (onlySiteId && String(siteId) !== String(onlySiteId)) {
    throw new SiteToolsError(404, "not_found", "Site not found");
  }
  await assertOwnedSite(ownerId, siteId);
  const portfolio = await Portfolio.findOne({ _id: siteId, owner: ownerId })
    .select("sections template")
    .lean();
  if (!portfolio) throw new SiteToolsError(404, "not_found", "Site not found");

  let sections = portfolio.sections || [];
  if (isSiteDraftsEnabled()) {
    const draft = await PortfolioDraft.findOne({ portfolioId: siteId }).lean();
    if (draft?.sections) {
      sections = draft.sections;
    }
  }

  const ordered = [...sections].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  return {
    siteId: String(siteId),
    sections: ordered.map((section) => ({
      id: String(section._id),
      type: section.type,
      order: section.order ?? 0,
      visible: section.visible !== false,
      componentId: componentIdForBlockType(section.type),
      title: sectionListTitle(section),
    })),
  };
}

const READINESS_HINTS = Object.freeze({
  slug_valid_ok: "Site slug meets public URL requirements.",
  slug_valid_fail: "Set a valid public slug before publishing.",
  has_visible_sections_ok: "At least one section is visible on the site.",
  has_visible_sections_fail: "Add or show at least one visible section.",
  has_hero_or_summary_ok: "A hero or summary section is visible.",
  has_hero_or_summary_fail: "Consider adding a visible hero or summary section.",
  draft_approval_live: "Published content is current; no draft awaiting approval.",
  draft_approval_pending: "Draft changes are awaiting owner approval before publish.",
  draft_approval_rejected: "Rejected draft changes must be resolved before publish.",
  draft_approval_approved: "Draft is approved and ready to publish.",
  visibility_public: "Site visibility is public.",
  visibility_private: "Site is private; set visibility to public when ready to launch.",
  domains_pending_ok: "Attached custom domains are active.",
  domains_pending_warn: "One or more custom domains are not verified or active yet.",
  domains_none: "No custom domains are attached.",
  has_version_ok: "At least one saved version snapshot exists.",
  has_version_warn: "Save a version snapshot to enable rollback.",
});

function legacySlugIsValidForReadiness(slug) {
  try {
    assertPublicSlug(slug);
    return true;
  } catch (_err) {
    return false;
  }
}

function sectionIsVisible(section) {
  return section && section.visible !== false;
}

function hasVisibleType(sections, types) {
  const set = new Set(types);
  return (sections || []).some((s) => set.has(s.type) && sectionIsVisible(s));
}

async function validateSiteReadiness({ userId, siteId, onlySiteId }) {
  const ownerId = userId;
  if (onlySiteId && String(siteId) !== String(onlySiteId)) {
    throw new SiteToolsError(404, "not_found", "Site not found");
  }
  await assertOwnedSite(ownerId, siteId);
  const portfolioSelect = isMcpDraftReadinessEnabled()
    ? "slug visibility sections publishedVersionNumber visibilitySetByOwner"
    : "slug visibility sections";
  const portfolio = await Portfolio.findOne({ _id: siteId, owner: ownerId })
    .select(portfolioSelect)
    .lean();
  if (!portfolio) throw new SiteToolsError(404, "not_found", "Site not found");

  let sections = portfolio.sections || [];
  let draftMode = false;
  let approvalState = "approved";
  let draft = null;

  if (isSiteDraftsEnabled()) {
    draft = await PortfolioDraft.findOne({ portfolioId: siteId }).lean();
    if (draft) {
      draftMode = true;
      approvalState = draft.approvalState || "pending_owner";
      if (draft.sections) sections = draft.sections;
    }
  }

  let slug = typeof portfolio.slug === "string" ? portfolio.slug.trim() : "";
  let slugOk = legacySlugIsValidForReadiness(slug);
  let readinessVisibility = null;

  if (isMcpDraftReadinessEnabled()) {
    const ctx = computeDraftReadinessContext(portfolio, draft);
    slug = ctx.slug;
    slugOk = slugIsValidForReadiness(slug);
    readinessVisibility = visibilityReadinessCheck(ctx);
  }
  const visibleSections = (sections || []).filter(sectionIsVisible);
  const hasVisible = visibleSections.length > 0;
  const hasHeroOrSummary = hasVisibleType(sections, ["hero", "summary"]);

  const checks = [];

  checks.push({
    id: "slug_valid",
    ok: slugOk,
    severity: "error",
    hint: slugOk ? READINESS_HINTS.slug_valid_ok : READINESS_HINTS.slug_valid_fail,
  });

  checks.push({
    id: "has_visible_sections",
    ok: hasVisible,
    severity: "error",
    hint: hasVisible
      ? READINESS_HINTS.has_visible_sections_ok
      : READINESS_HINTS.has_visible_sections_fail,
  });

  checks.push({
    id: "has_hero_or_summary",
    ok: hasHeroOrSummary,
    severity: "warning",
    hint: hasHeroOrSummary
      ? READINESS_HINTS.has_hero_or_summary_ok
      : READINESS_HINTS.has_hero_or_summary_fail,
  });

  if (!draftMode) {
    checks.push({
      id: "draft_approval",
      ok: true,
      severity: "info",
      hint: READINESS_HINTS.draft_approval_live,
    });
  } else if (approvalState === "approved") {
    checks.push({
      id: "draft_approval",
      ok: true,
      severity: "info",
      hint: READINESS_HINTS.draft_approval_approved,
    });
  } else if (approvalState === "rejected") {
    checks.push({
      id: "draft_approval",
      ok: false,
      severity: "warning",
      hint: READINESS_HINTS.draft_approval_rejected,
    });
  } else {
    checks.push({
      id: "draft_approval",
      ok: false,
      severity: "warning",
      hint: READINESS_HINTS.draft_approval_pending,
    });
  }

  const visibilityCheck = readinessVisibility || (() => {
    const isPublic = portfolio.visibility === "public";
    return {
      ok: isPublic,
      severity: isPublic ? "info" : "warning",
      hint: isPublic ? READINESS_HINTS.visibility_public : READINESS_HINTS.visibility_private,
    };
  })();
  checks.push({
    id: "visibility",
    ok: visibilityCheck.ok,
    severity: visibilityCheck.severity,
    hint: visibilityCheck.hint,
  });

  const domains = (await sitesService.loadDomains(ownerId, [siteId])).get(String(siteId)) || [];
  const pendingDomains = domains.filter((d) => d.status !== "active");
  if (domains.length === 0) {
    checks.push({
      id: "domains_pending",
      ok: true,
      severity: "info",
      hint: READINESS_HINTS.domains_none,
    });
  } else if (pendingDomains.length > 0) {
    checks.push({
      id: "domains_pending",
      ok: false,
      severity: "warning",
      hint: READINESS_HINTS.domains_pending_warn,
    });
  } else {
    checks.push({
      id: "domains_pending",
      ok: true,
      severity: "info",
      hint: READINESS_HINTS.domains_pending_ok,
    });
  }

  const versions = await portfolioDraftService.listVersions(siteId);
  const hasVersion = versions.length > 0;
  checks.push({
    id: "has_version",
    ok: hasVersion,
    severity: hasVersion ? "info" : "warning",
    hint: hasVersion ? READINESS_HINTS.has_version_ok : READINESS_HINTS.has_version_warn,
  });

  const ready = checks.filter((c) => c.severity === "error").every((c) => c.ok);

  return {
    siteId: String(siteId),
    ready,
    checks,
  };
}

async function getSiteStatus({ ownerId, siteId }) {
  await assertOwnedSite(ownerId, siteId);
  const portfolio = await Portfolio.findOne({ _id: siteId, owner: ownerId })
    .select("slug visibility")
    .lean();
  if (!portfolio) throw new SiteToolsError(404, "not_found", "Site not found");

  let draftMode = false;
  let approvalState = "approved";

  if (isSiteDraftsEnabled()) {
    const draft = await PortfolioDraft.findOne({ portfolioId: siteId }).lean();
    if (draft) {
      draftMode = true;
      approvalState = draft.approvalState || "pending_owner";
    }
  }

  const domains = await sitesService.loadDomains(ownerId, [siteId]);
  const versions = await portfolioDraftService.listVersions(siteId);
  const latestVersionNumber = versions.length > 0 ? versions[0].versionNumber : null;
  const slug = typeof portfolio.slug === "string" ? portfolio.slug.trim().toLowerCase() : "";

  const status = {
    siteId: String(siteId),
    slug,
    published: portfolio.visibility === "public",
    draftMode,
    approvalState,
    domains: domains.get(String(siteId)) || [],
    latestVersionNumber,
  };
  if (isSitePublishStateEnabled()) {
    const publishState = await portfolioDraftService.getSitePublishState(siteId);
    status.publishedVersionNumber = publishState.publishedVersionNumber;
    status.hasUnpublishedChanges = publishState.hasUnpublishedChanges;
    status.changedFields = publishState.changedFields;
  }
  return status;
}

function mapVersionDiffError(err) {
  if (err instanceof portfolioVersionDiff.VersionDiffError) {
    throw new SiteToolsError(err.status, err.code, err.message, err.details);
  }
  throw err;
}

async function listSiteVersionsPublic({ ownerId, siteId }) {
  assertFeatureVersionDiffEnabled();
  return listSiteVersions({ ownerId, siteId });
}

async function getSiteVersion(args) {
  try {
    return await portfolioVersionDiff.getPortfolioVersion(args);
  } catch (err) {
    mapVersionDiffError(err);
  }
}

async function diffSiteVersions(args) {
  try {
    return await portfolioVersionDiff.diffPortfolioVersions(args);
  } catch (err) {
    mapVersionDiffError(err);
  }
}

async function revertSiteVersion({ ownerId, siteId, versionNumber, source = "api" }) {
  await assertOwnedSite(ownerId, siteId);
  const parsed = Number(versionNumber);
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new SiteToolsError(400, "validation_error", "versionNumber must be a positive integer", {
      field: "versionNumber",
    });
  }
  let result;
  try {
    result = await portfolioDraftService.revertVersionToDraft(siteId, parsed, ownerId);
  } catch (err) {
    if (err?.name === "VersionRevertBackupError") {
      throw new SiteToolsError(err.status || 400, err.code || "validation_error", err.message);
    }
    throw err;
  }
  if (!result) {
    throw new SiteToolsError(404, "not_found", "Version not found");
  }
  let versionNumberRecorded = null;
  if (isSiteDraftsEnabled()) {
    versionNumberRecorded = await portfolioDraftService.recordWriteVersion(siteId, ownerId, {
      source: source === "mcp" ? "ai" : "api",
    });
  }
  return {
    siteId: String(siteId),
    revertedFromVersion: result.revertedFromVersion,
    approvalState: result.draft?.approvalState || "pending_owner",
    note: result.note,
    ...(versionNumberRecorded ? { versionNumber: versionNumberRecorded } : {}),
    ...(isVersionRevertBackupEnabled() && result.previousVersionNumber != null
      ? { previousVersionNumber: result.previousVersionNumber }
      : {}),
  };
}

async function publishSite({ ownerId, siteId }) {
  await assertOwnedSite(ownerId, siteId);
  if (isSiteDraftsEnabled()) {
    const result = await portfolioDraftService.publishDraft(siteId, ownerId);
    if (!result) throw new SiteToolsError(404, "not_found", "Site not found");
    const payload = {
      siteId: String(siteId),
      published: true,
      versionNumber: result.versionNumber,
      visibility: result.portfolio.visibility,
    };
    if (isMcpSiteDesignSettingsEnabled()) {
      payload.slug =
        typeof result.portfolio.slug === "string" ? result.portfolio.slug : "";
    }
    return payload;
  }
  const updated = await portfolioService.updatePortfolio(siteId, { visibility: "public" });
  if (!updated) throw new SiteToolsError(404, "not_found", "Site not found");
  const payload = {
    siteId: String(siteId),
    published: true,
    visibility: updated.visibility || "public",
  };
  if (isMcpSiteDesignSettingsEnabled()) {
    payload.slug = typeof updated.slug === "string" ? updated.slug : "";
  }
  return payload;
}

module.exports = {
  SiteToolsError,
  CONTENT_KEYS,
  findSection,
  templateSupportsSection,
  mergeContentIntoSection,
  createSite,
  getSiteContent,
  updateSiteContent,
  updateSiteSettings,
  submitForPublish,
  publishSite,
  listSiteVersions,
  getSiteStatus,
  validateSiteReadiness,
  listSiteSections,
  listSiteVersionsPublic,
  getSiteVersion,
  diffSiteVersions,
  revertSiteVersion,
  extractContentFromSections,
  recordMcpWriteVersion,
};