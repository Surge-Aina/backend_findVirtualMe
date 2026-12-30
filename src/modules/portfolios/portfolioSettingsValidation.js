const mongoose = require("mongoose");
const Portfolio = require("./models/Portfolio");
const { assertPublicSlug } = require("../public-api/siteSettingsValidation");

function portfolioService() {
  return require("./portfolio.service");
}

function designEditModule() {
  return require("../public-api/designEdit.service");
}

function portfolioValidationError(message, { code = "INVALID_PORTFOLIO_INPUT", status = 400, details } = {}) {
  const err = new Error(message);
  err.name = "PortfolioValidationError";
  err.status = status;
  err.code = code;
  err.details = details;
  return err;
}

function mapDesignEditError(err) {
  if (err?.name !== "DesignEditError") throw err;
  return portfolioValidationError(err.message, {
    code: err.code || "validation_error",
    status: err.status || 400,
    details: err.details,
  });
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function preserveStringField(incoming, stored) {
  if (typeof incoming !== "string") {
    throw portfolioValidationError("Field must be a string", { code: "INVALID_PORTFOLIO_INPUT" });
  }
  const trimmed = incoming.trim();
  if (stored !== undefined && stored !== null && trimmed === String(stored).trim()) {
    return stored;
  }
  return incoming;
}

function validateVisibility(value) {
  if (value !== "public" && value !== "private") {
    throw portfolioValidationError("visibility must be public or private", {
      code: "INVALID_PORTFOLIO_INPUT",
    });
  }
  return value;
}

function validateHideBranding(value) {
  if (typeof value !== "boolean") {
    throw portfolioValidationError("hideBranding must be a boolean", {
      code: "INVALID_PORTFOLIO_INPUT",
    });
  }
  return value;
}

async function validateSlugUpdate(rawSlug, storedSlug, portfolioId, { mcp = false } = {}) {
  if (typeof rawSlug !== "string") {
    throw portfolioValidationError("slug must be a string", { code: "INVALID_SLUG" });
  }
  const trimmedIncoming = rawSlug.trim();
  if (storedSlug !== undefined && storedSlug !== null && trimmedIncoming === String(storedSlug).trim()) {
    return storedSlug;
  }
  let normalized;
  try {
    normalized = assertPublicSlug(rawSlug);
  } catch (err) {
    throw portfolioValidationError(err.message, { code: err.code || "INVALID_SLUG" });
  }
  const clash = await Portfolio.findOne({ slug: normalized, _id: { $ne: portfolioId } })
    .select("_id")
    .lean();
  if (clash) {
    throw portfolioValidationError(mcp ? "slug already in use" : "Slug already taken", {
      code: mcp ? "conflict" : "DUPLICATE_SLUG",
      status: mcp ? 409 : 400,
    });
  }
  return normalized;
}

const DASHBOARD_SOCIAL_KEYS = new Set([
  "github",
  "linkedin",
  "twitter",
  "instagram",
  "website",
  "email",
]);

function sanitizeDashboardSocialLinks(links, storedLinks = {}) {
  if (!isPlainObject(links)) {
    throw portfolioValidationError("socialLinks must be an object", { code: "INVALID_PORTFOLIO_INPUT" });
  }
  const { sanitizeSocialLinksInput } = designEditModule();
  const keys = Object.keys(links);
  if (keys.length > 8) {
    throw portfolioValidationError("Too many social link fields", { code: "INVALID_PORTFOLIO_INPUT" });
  }
  for (const key of keys) {
    if (!DASHBOARD_SOCIAL_KEYS.has(key)) {
      throw portfolioValidationError("Unknown social link field", { code: "INVALID_PORTFOLIO_INPUT" });
    }
  }

  const out = { ...(storedLinks || {}) };
  for (const [key, raw] of Object.entries(links)) {
    if (raw === undefined || raw === null || raw === "") {
      out[key] = "";
      continue;
    }
    if (typeof raw !== "string") {
      throw portfolioValidationError("Invalid social link", { code: "INVALID_PORTFOLIO_INPUT" });
    }
    const trimmed = raw.trim();
    const stored = storedLinks?.[key];
    if (stored !== undefined && trimmed === String(stored).trim()) {
      out[key] = stored;
      continue;
    }
    if (key === "email") {
      try {
        out[key] = sanitizeSocialLinksInput({ [key]: trimmed })[key];
      } catch (err) {
        throw mapDesignEditError(err);
      }
      continue;
    }
    const lower = trimmed.toLowerCase();
    if (/^(javascript|data):/i.test(lower)) {
      throw portfolioValidationError("Invalid social link URL", { code: "INVALID_PORTFOLIO_INPUT" });
    }
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      sanitizeSocialLinksInput({ [key]: candidate });
    } catch (err) {
      throw mapDesignEditError(err);
    }
    out[key] = trimmed;
  }
  return out;
}

async function applyPortfolioSettingsValidation(portfolioId, updates, baseline, options = {}) {
  const { mcp = false } = options;
  const out = { ...updates };

  if (out.title !== undefined) {
    out.title = preserveStringField(out.title, baseline?.title);
  }
  if (out.slug !== undefined) {
    out.slug = await validateSlugUpdate(out.slug, baseline?.slug, portfolioId, { mcp });
  }
  if (out.visibility !== undefined) {
    out.visibility = validateVisibility(out.visibility);
  }
  if (out.hideBranding !== undefined) {
    out.hideBranding = validateHideBranding(out.hideBranding);
  }
  if (out.socialLinks !== undefined) {
    out.socialLinks = sanitizeDashboardSocialLinks(out.socialLinks, baseline?.socialLinks);
  }

  return out;
}

function sectionIdStr(section) {
  const id = section?._id ?? section?.id;
  return id != null ? String(id) : "";
}

function assertFullSectionReorder(orderedIds, sections) {
  if (!Array.isArray(orderedIds)) {
    throw portfolioValidationError("orderedIds must be an array", { code: "INVALID_SECTION_ORDER" });
  }
  const expected = (sections || []).map((s) => sectionIdStr(s)).filter(Boolean);

  if (orderedIds.length !== expected.length) {
    throw portfolioValidationError("Invalid section order", { code: "INVALID_SECTION_ORDER" });
  }

  const seen = new Set();
  const received = [];
  for (const id of orderedIds) {
    if (typeof id !== "string") {
      throw portfolioValidationError("Invalid section order", { code: "INVALID_SECTION_ORDER" });
    }
    if (!mongoose.isValidObjectId(id)) {
      throw portfolioValidationError("Invalid section order", { code: "INVALID_SECTION_ORDER" });
    }
    received.push(id);
    if (seen.has(id)) {
      throw portfolioValidationError("Invalid section order", { code: "INVALID_SECTION_ORDER" });
    }
    seen.add(id);
  }

  const expectedSet = new Set(expected);
  for (const id of received) {
    if (!expectedSet.has(id)) {
      throw portfolioValidationError("Section not found", { code: "INVALID_SECTION_ID" });
    }
  }
}

function assertSectionIdsInSectionsUpdate(sections, baselineSections, options = {}) {
  if (!Array.isArray(sections)) return;
  const baselineIds = new Set((baselineSections || []).map((s) => sectionIdStr(s)).filter(Boolean));
  const allowedNew =
    options.allowedNewSectionId != null ? String(options.allowedNewSectionId) : null;
  let allowedNewCount = 0;

  if (allowedNew && baselineIds.has(allowedNew)) {
    throw portfolioValidationError("Section not found", { code: "INVALID_SECTION_ID" });
  }

  for (const section of sections) {
    const id = sectionIdStr(section);
    if (!id) continue;
    if (!mongoose.isValidObjectId(id)) {
      throw portfolioValidationError("Section not found", { code: "INVALID_SECTION_ID" });
    }
    if (baselineIds.has(id)) continue;
    if (allowedNew && id === allowedNew) {
      allowedNewCount += 1;
      continue;
    }
    throw portfolioValidationError("Section not found", { code: "INVALID_SECTION_ID" });
  }

  if (allowedNew && allowedNewCount !== 1) {
    throw portfolioValidationError("Section not found", { code: "INVALID_SECTION_ID" });
  }
  const maxSections = portfolioService().MAX_PORTFOLIO_SECTIONS;
  if (sections.length > maxSections) {
    throw portfolioValidationError(`sections exceed the maximum of ${maxSections}`, {
      code: "SECTION_LIMIT_EXCEEDED",
      details: { maxSections, received: sections.length },
    });
  }
}

function findSection(sections, sectionId) {
  const sid = String(sectionId);
  return (sections || []).find((s) => sectionIdStr(s) === sid) || null;
}

module.exports = {
  applyPortfolioSettingsValidation,
  assertFullSectionReorder,
  assertSectionIdsInSectionsUpdate,
  findSection,
  portfolioValidationError,
  sectionIdStr,
};