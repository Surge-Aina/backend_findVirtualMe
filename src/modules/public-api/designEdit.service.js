const mongoose = require("mongoose");
const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const { pickHeroFields } = require("../portfolios/sectionDataAllowlist");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isMcpDesignEditEnabled } = require("../../shared/config/mcpDesignEdit");
const { maybeSavePreEditVersion, withMcpVersionFields } = require("./mcpDraftWriteHelpers");
const { isSafeSameSitePath } = require("../site-export/sanitizeUrl");

const HERO_TEXT_FIELDS = new Set([
  "title",
  "subtitle",
  "description",
  "practiceName",
  "tagline",
  "primaryButtonText",
  "secondaryButtonText",
]);
const HERO_CTA_URL_FIELDS = new Set(["primaryButtonUrl", "secondaryButtonUrl", "ctaUrl"]);
const HERO_IMAGE_URL_FIELDS = new Set(["imageUrl"]);
const HERO_MCP_FIELDS = new Set([
  ...HERO_TEXT_FIELDS,
  ...HERO_CTA_URL_FIELDS,
  ...HERO_IMAGE_URL_FIELDS,
]);

const SOCIAL_LINK_KEYS = new Set(["github", "linkedin", "twitter", "instagram", "website", "email"]);
const MAX_SOCIAL_KEYS = 8;
const MAX_SOCIAL_VALUE_LEN = 2048;

const FORBIDDEN_SCHEME = /^(javascript:|data:|vbscript:)/i;
const FRAGMENT_CHARS = /^[a-zA-Z0-9_.~%-]*$/;

class DesignEditError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "DesignEditError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function assertDesignEditEnabled() {
  if (!isMcpDesignEditEnabled()) {
    throw new DesignEditError(404, "not_found", "Tool not available");
  }
  if (!isSiteDraftsEnabled()) {
    throw new DesignEditError(403, "DRAFTS_REQUIRED", "Site drafts must be enabled for design edits");
  }
}

const designBackupErrors = {
  internal: (message) => new DesignEditError(500, "internal_error", message),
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
    throw new DesignEditError(404, "not_found", "Site not found");
  }
  if (!mongoose.isValidObjectId(siteId)) {
    throw new DesignEditError(404, "not_found", "Site not found");
  }
  const owned = await portfolioService.assertPortfolioOwner(siteId, ownerId);
  if (!owned.ok) {
    const status = owned.status === 403 ? 404 : owned.status;
    throw new DesignEditError(status, "not_found", "Site not found");
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function rejectUrl(field) {
  throw new DesignEditError(400, "validation_error", "Invalid URL", { field });
}

function normalizeHeroCtaUrl(raw, field) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") rejectUrl(field);
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (FORBIDDEN_SCHEME.test(lower) || trimmed.startsWith("//")) rejectUrl(field);
  if (trimmed.startsWith("#")) {
    const fragment = trimmed.slice(1);
    if (fragment.length > 512 || (fragment && !FRAGMENT_CHARS.test(fragment))) rejectUrl(field);
    return trimmed;
  }
  if (trimmed === "/" || trimmed.startsWith("/")) {
    if (trimmed === "/") return "/";
    if (!isSafeSameSitePath(trimmed)) rejectUrl(field);
    return trimmed;
  }
  if (!/^https?:\/\//i.test(trimmed)) rejectUrl(field);
  return trimmed;
}

function normalizeHeroImageUrl(raw, field) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") rejectUrl(field);
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (FORBIDDEN_SCHEME.test(lower) || trimmed.startsWith("//")) rejectUrl(field);
  if (trimmed.startsWith("#")) rejectUrl(field);
  if (trimmed === "/" || trimmed.startsWith("/")) {
    if (trimmed === "/") return "/";
    if (!isSafeSameSitePath(trimmed)) rejectUrl(field);
    return trimmed;
  }
  if (!/^https?:\/\//i.test(trimmed)) rejectUrl(field);
  return trimmed;
}

function normalizeSocialEmail(value, field) {
  if (typeof value !== "string") {
    throw new DesignEditError(400, "validation_error", "Invalid email", { field });
  }
  let trimmed = value.trim().slice(0, MAX_SOCIAL_VALUE_LEN);
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (FORBIDDEN_SCHEME.test(lower) || trimmed.startsWith("//")) {
    throw new DesignEditError(400, "validation_error", "Invalid email", { field });
  }
  if (/^mailto:/i.test(trimmed)) {
    if (/[\x00-\x1f\x7f]/.test(trimmed) || /%(?:0d|0a)/i.test(trimmed)) {
      throw new DesignEditError(400, "validation_error", "Invalid email", { field });
    }
    return trimmed;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    throw new DesignEditError(400, "validation_error", "Invalid email", { field });
  }
  return trimmed;
}

function normalizeSocialHttpUrl(value, field) {
  if (typeof value !== "string") rejectUrl(field);
  const trimmed = value.trim().slice(0, MAX_SOCIAL_VALUE_LEN);
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (FORBIDDEN_SCHEME.test(lower) || trimmed.startsWith("//")) rejectUrl(field);
  if (!/^https?:\/\//i.test(trimmed)) rejectUrl(field);
  return trimmed;
}

function sanitizeHeroFieldsInput(fields) {
  if (!isPlainObject(fields)) {
    throw new DesignEditError(400, "validation_error", "fields must be an object", { field: "fields" });
  }
  const unknown = Object.keys(fields).filter((key) => !HERO_MCP_FIELDS.has(key));
  if (unknown.length > 0) {
    throw new DesignEditError(400, "validation_error", "Unknown field in hero update", {
      field: "fields",
    });
  }
  const textPayload = {};
  for (const key of HERO_TEXT_FIELDS) {
    if (fields[key] !== undefined) textPayload[key] = fields[key];
  }
  const picked = pickHeroFields({ ...textPayload });
  const out = { ...picked };
  for (const key of HERO_CTA_URL_FIELDS) {
    if (fields[key] !== undefined) out[key] = normalizeHeroCtaUrl(fields[key], key);
  }
  for (const key of HERO_IMAGE_URL_FIELDS) {
    if (fields[key] !== undefined) out[key] = normalizeHeroImageUrl(fields[key], key);
  }
  return out;
}

function sanitizeSocialLinksInput(links) {
  if (!isPlainObject(links)) {
    throw new DesignEditError(400, "validation_error", "links must be an object", { field: "links" });
  }
  const keys = Object.keys(links);
  if (keys.length > MAX_SOCIAL_KEYS) {
    throw new DesignEditError(400, "validation_error", "Too many social link fields", { field: "links" });
  }
  for (const key of keys) {
    if (!SOCIAL_LINK_KEYS.has(key)) {
      throw new DesignEditError(400, "validation_error", "Unknown social link field", { field: "links" });
    }
  }
  const out = {};
  for (const key of keys) {
    const raw = links[key];
    if (raw === undefined || raw === null || raw === "") {
      out[key] = "";
      continue;
    }
    if (key === "email") {
      out[key] = normalizeSocialEmail(raw, key);
    } else {
      out[key] = normalizeSocialHttpUrl(raw, key);
    }
  }
  return out;
}

async function ensureDraftReady(siteId, draftSource) {
  await portfolioDraftService.ensureDraftForSource(siteId, draftSource);
  const ownerDraft = await portfolioDraftService.getOwnerDraft(siteId);
  if (!ownerDraft?.hasDraft) {
    throw new DesignEditError(500, "internal_error", "Could not load site draft");
  }
  return ownerDraft.draft;
}

async function recordMcpVersion(ctx) {
  const versionNumber = await portfolioDraftService.recordWriteVersion(ctx.siteId, ctx.ownerId, {
    source: "ai",
  });
  return versionNumber ?? undefined;
}

async function updateHeroSection({ auth, siteId, sectionId, fields, onlySiteId }) {
  assertDesignEditEnabled();
  const ctx = buildMcpWriteContext(auth, siteId);
  await assertOwnedSite(ctx.ownerId, siteId, onlySiteId);

  if (!mongoose.isValidObjectId(sectionId)) {
    throw new DesignEditError(400, "validation_error", "Invalid section id", { field: "sectionId" });
  }

  const sanitizedFields = sanitizeHeroFieldsInput(fields);
  const sectionsForValidation = await portfolioDraftService.getSectionsForMcpValidation(ctx.siteId);
  if (!sectionsForValidation) {
    throw new DesignEditError(404, "not_found", "Site not found");
  }
  const section = sectionsForValidation.find((s) => String(s._id) === String(sectionId));
  if (!section) {
    throw new DesignEditError(404, "not_found", "Section not found");
  }
  if (section.type !== "hero") {
    throw new DesignEditError(400, "validation_error", "Section is not a hero block", {
      field: "sectionId",
    });
  }

  const merged = { ...(section.data || {}), ...sanitizedFields };
  let validated;
  try {
    validated = portfolioService.validateSectionData("hero", merged);
  } catch (err) {
    throw new DesignEditError(400, "validation_error", "Invalid hero section data", {
      field: "fields",
    });
  }

  await ensureDraftReady(ctx.siteId, ctx.draftSource);
  const previousVersionNumber = await maybeSavePreEditVersion(
    ctx,
    portfolioDraftService,
    designBackupErrors
  );

  const updated = await portfolioDraftService.updateDraftSection(ctx.siteId, sectionId, validated);
  if (!updated) {
    throw new DesignEditError(404, "not_found", "Section not found");
  }

  await portfolioDraftService.applyExternalDraftSource(updated, ctx.draftSource);
  const versionNumber = await recordMcpVersion(ctx);
  const hero = updated.sections.id(sectionId) ||
    updated.sections.find((s) => String(s._id) === String(sectionId));
  const envelope = {
    siteId: String(ctx.siteId),
    draftMode: true,
    approvalState: updated.approvalState || "pending_owner",
    section: {
      sectionId: String(hero._id),
      type: "hero",
      data: pickHeroFields(hero.data || {}),
    },
  };
  for (const key of [...HERO_CTA_URL_FIELDS, ...HERO_IMAGE_URL_FIELDS]) {
    if (hero.data?.[key] !== undefined) {
      envelope.section.data[key] = hero.data[key];
    }
  }
  return withMcpVersionFields(envelope, { previousVersionNumber, versionNumber });
}

async function updateSocialLinks({ auth, siteId, links, onlySiteId }) {
  assertDesignEditEnabled();
  const ctx = buildMcpWriteContext(auth, siteId);
  await assertOwnedSite(ctx.ownerId, siteId, onlySiteId);

  const sanitized = sanitizeSocialLinksInput(links);

  const sectionsForValidation = await portfolioDraftService.getSectionsForMcpValidation(ctx.siteId);
  if (!sectionsForValidation) {
    throw new DesignEditError(404, "not_found", "Site not found");
  }

  const ownerDraft = await portfolioDraftService.getOwnerDraft(ctx.siteId);
  const socialBase =
    ownerDraft?.hasDraft && ownerDraft.draft?.socialLinks
      ? ownerDraft.draft.socialLinks
      : ownerDraft?.published?.socialLinks || {};
  const mergedSocial = { ...socialBase, ...sanitized };

  await ensureDraftReady(ctx.siteId, ctx.draftSource);
  const previousVersionNumber = await maybeSavePreEditVersion(
    ctx,
    portfolioDraftService,
    designBackupErrors
  );

  const draft = await portfolioDraftService.updateDraftPortfolio(ctx.siteId, {
    socialLinks: mergedSocial,
  });
  if (!draft) {
    throw new DesignEditError(404, "not_found", "Site not found");
  }

  await portfolioDraftService.applyExternalDraftSource(draft, ctx.draftSource);
  const versionNumber = await recordMcpVersion(ctx);
  const envelope = {
    siteId: String(ctx.siteId),
    draftMode: true,
    approvalState: draft.approvalState || "pending_owner",
    socialLinks: draft.socialLinks || {},
  };
  return withMcpVersionFields(envelope, { previousVersionNumber, versionNumber });
}

module.exports = {
  DesignEditError,
  sanitizeHeroFieldsInput,
  sanitizeSocialLinksInput,
  updateHeroSection,
  updateSocialLinks,
};