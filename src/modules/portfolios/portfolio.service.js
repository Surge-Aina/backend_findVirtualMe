const mongoose = require("mongoose");
const Portfolio = require("./models/Portfolio");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const planLimits = require("./planLimits.service");
const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const {
  attachPortfolioToOwnerWorkspace,
  logProvisionFailure,
} = require("../account-teams/workspaceProvisioning.service");

function accountAccessService() {
  return require("../account-teams/accountAccess.service");
}
const portfolioDraftService = require("./portfolioDraft.service");
const { isPortfolioEditPrevalidationEnabled } = require("../../shared/config/portfolioEditPrevalidation");
const { isPortfolioLegacySectionCompatEnabled } = require("../../shared/config/portfolioLegacySectionCompat");
const {
  applyPortfolioSettingsValidation,
  assertFullSectionReorder,
} = require("./portfolioSettingsValidation");
const { readLegacyPortfolioById } = require("../../../scripts/migratePortfolios");
const { notifySitePublished, notifyBusinessProfileUpdated } = require("../public-api/lifecycleEvents");
const { buildBusinessProfile, publishedContact } = require("../public-api/businessProfile");
const DomainRoute = require("../domains/DomainRouter/DomainRouter.model");
const { normalizeDomain } = require("../domains/DomainRouter/utils/domainHelpers");
const { deleteManyByPrefix } = require("../../shared/services/s3Service");
const { getDefaultSections } = require("./models/templateDefaults");
const {
  BLOCK_TYPES,
  KNOWN_BLOCK_TYPES,
  getBlockTypesForTemplate,
  isKnownBlockType,
} = require("./models/blockTypes");
const { stripForbiddenKeysOnly } = require("./sectionDataAllowlist");
const { isSectionUrlValidationEnabled } = require("../../shared/config/sectionUrlValidation");
const { assertDashboardSectionUrls } = require("./sectionUrlValidation.service");
const {
  redactPublicPortfolioDocument,
  PUBLIC_PORTFOLIO_LIST_MAX,
} = require("./publicPortfolioPrivacy");
const { isPublicPortfolioPrivacyEnabled } = require("../../shared/config/publicPortfolioPrivacy");
const { isPortfolioDefaultSlugEnabled } = require("../../shared/config/portfolioDefaultSlug");
const { assertPublicSlug } = require("../public-api/siteSettingsValidation");
const { buildDefaultSlugCandidates } = require("./defaultPortfolioSlug");

const MAX_PORTFOLIO_SECTIONS = 24;
const MAX_SECTION_DATA_BYTES = 50 * 1024;
const MAX_THEME_TOKENS_BYTES = 50 * 1024;
const MAX_BLOCK_HINTS = 5;

class PortfolioValidationError extends Error {
  constructor(message, { status = 400, code = "INVALID_PORTFOLIO_INPUT", details } = {}) {
    super(message);
    this.name = "PortfolioValidationError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function getJsonSizeBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value), "utf8");
  } catch (err) {
    return Infinity;
  }
}

function getBlockCatalog(template) {
  if (!template) {
    return Object.entries(BLOCK_TYPES).map(([type, meta]) => ({ type, ...meta }));
  }
  return getBlockTypesForTemplate(template);
}

function scoreBlockHint(block, requestedCapability) {
  if (!requestedCapability) return 0;

  const query = requestedCapability.toLowerCase();
  const haystack = [block.type, block.label, block.description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (haystack === query) return 100;
  if (haystack.includes(query)) return 50;

  return query.split(/\s+/).reduce((score, token) => {
    if (!token) return score;
    return haystack.includes(token) ? score + 10 : score;
  }, 0);
}

function getClosestKnownBlocks(template, requestedCapability) {
  const catalog = getBlockCatalog(template);
  const ranked = catalog
    .map((block) => ({
      type: block.type,
      score: scoreBlockHint(block, requestedCapability),
    }))
    .sort((a, b) => b.score - a.score || a.type.localeCompare(b.type))
    .slice(0, MAX_BLOCK_HINTS)
    .map((item) => item.type);

  return ranked.length ? ranked : KNOWN_BLOCK_TYPES.slice(0, MAX_BLOCK_HINTS);
}

function buildUnknownBlockTypeError(blockType, { template, requestedCapability } = {}) {
  return new PortfolioValidationError(`Unknown block type: ${blockType}`, {
    code: "UNSUPPORTED_BLOCK_NEED",
    details: {
      blockType,
      template: template || null,
      requestedCapability: requestedCapability || null,
      closestKnownBlocks: getClosestKnownBlocks(template, requestedCapability),
    },
  });
}

function validateSectionData(blockType, data) {
  if (data === undefined) return {};
  if (!isPlainObject(data)) {
    throw new PortfolioValidationError(
      `Section data for "${blockType}" must be an object`,
      {
        code: "INVALID_SECTION_DATA",
        details: { blockType },
      }
    );
  }

  const rawSizeBytes = getJsonSizeBytes(data);
  if (rawSizeBytes > MAX_SECTION_DATA_BYTES) {
    throw new PortfolioValidationError(
      `Section data for "${blockType}" exceeds ${MAX_SECTION_DATA_BYTES} bytes`,
      {
        code: "SECTION_DATA_TOO_LARGE",
        details: {
          blockType,
          sizeBytes: rawSizeBytes,
          maxBytes: MAX_SECTION_DATA_BYTES,
        },
      }
    );
  }

  const sanitized = stripForbiddenKeysOnly(data);
  if (isSectionUrlValidationEnabled()) {
    assertDashboardSectionUrls(sanitized, blockType);
  }
  return sanitized;
}

function normalizeThemeId(themeId, template) {
  if (themeId === undefined) {
    return template === "agent" ? "aurora" : "";
  }
  if (themeId === null) return "";
  const value = String(themeId).trim();
  return value.slice(0, 64);
}

function normalizeThemeTokens(themeTokens) {
  if (themeTokens === undefined) return {};
  if (!isPlainObject(themeTokens)) {
    throw new PortfolioValidationError("themeTokens must be an object", {
      code: "INVALID_THEME_TOKENS",
    });
  }

  const { assertFlatThemeTokens } = require("../public-api/siteSettingsValidation");
  const flat = assertFlatThemeTokens(themeTokens);

  const sizeBytes = getJsonSizeBytes(flat);
  if (sizeBytes > MAX_THEME_TOKENS_BYTES) {
    throw new PortfolioValidationError(
      `themeTokens exceed the maximum of ${MAX_THEME_TOKENS_BYTES} bytes`,
      {
        code: "THEME_TOKENS_TOO_LARGE",
        details: { sizeBytes, maxBytes: MAX_THEME_TOKENS_BYTES },
      }
    );
  }

  return flat;
}

function shouldNotifySitePublished(beforeDoc, afterDoc) {
  const after = plainPortfolio(afterDoc);
  const before = plainPortfolio(beforeDoc);
  if (!after || after.visibility !== "public") return false;
  if (!before) return true;
  const firstVersionedPublish = (before.publishedVersionNumber || 0) === 0;
  const becamePublic = before.visibility !== "public";
  return firstVersionedPublish || becamePublic;
}

function normalizePageBannerDefaults(value) {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) {
    throw new PortfolioValidationError("pageBannerDefaults must be an object", {
      code: "INVALID_PAGE_BANNER_DEFAULTS",
    });
  }
  const out = {};
  if (typeof value.backgroundImage === "string") out.backgroundImage = value.backgroundImage;
  if (typeof value.gradientFrom === "string") out.gradientFrom = value.gradientFrom;
  if (typeof value.gradientTo === "string") out.gradientTo = value.gradientTo;
  return out;
}

function normalizeNavBrand(value) {
  if (value === undefined || value === null) {
    return {
      mode: "none",
      iconKey: "",
      initialsText: "",
      initialsFill: "color",
      initialsBgColor: "#2563eb",
      initialsBgImageUrl: "",
    };
  }
  if (!isPlainObject(value)) {
    throw new PortfolioValidationError("navBrand must be an object", {
      code: "INVALID_NAV_BRAND",
    });
  }
  const mode = ["none", "icon", "initials"].includes(value.mode) ? value.mode : "none";
  const iconKey =
    typeof value.iconKey === "string" ? value.iconKey.trim().slice(0, 64) : "";
  const initialsText =
    typeof value.initialsText === "string" ? value.initialsText.trim().slice(0, 2) : "";
  const initialsFill = value.initialsFill === "image" ? "image" : "color";
  const initialsBgColor =
    typeof value.initialsBgColor === "string" ? value.initialsBgColor.trim().slice(0, 64) : "#2563eb";
  const initialsBgImageUrl =
    typeof value.initialsBgImageUrl === "string" ? value.initialsBgImageUrl.trim().slice(0, 2048) : "";
  return {
    mode,
    iconKey,
    initialsText,
    initialsFill,
    initialsBgColor: initialsBgColor || "#2563eb",
    initialsBgImageUrl,
  };
}

function normalizeSubUserSettings(value) {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) {
    throw new PortfolioValidationError("subUserSettings must be an object", {
      code: "INVALID_SUB_USER_SETTINGS",
    });
  }
  const out = {};
  if (value.allowBookingCancellation !== undefined) {
    out.allowBookingCancellation = Boolean(value.allowBookingCancellation);
  }
  return out;
}

function normalizeLayoutMode(layoutMode, template) {
  if (layoutMode === undefined || layoutMode === null || layoutMode === "") {
    return template === "agent" ? "stacked" : "auto";
  }

  const normalized = String(layoutMode).trim();
  if (!["auto", "singleSection", "stacked"].includes(normalized)) {
    throw new PortfolioValidationError(`Unsupported layoutMode: ${layoutMode}`, {
      code: "INVALID_LAYOUT_MODE",
      details: {
        allowed: ["auto", "singleSection", "stacked"],
      },
    });
  }
  return normalized;
}

function prepareSection(section, index, options = {}) {
  const { template, requestedCapability } = options;

  if (!isPlainObject(section)) {
    throw new PortfolioValidationError("Each section must be an object", {
      code: "INVALID_SECTION",
    });
  }

  const type = typeof section.type === "string" ? section.type.trim() : "";
  if (!type) {
    throw new PortfolioValidationError("Each section requires a type", {
      code: "SECTION_TYPE_REQUIRED",
    });
  }

  if (!isKnownBlockType(type)) {
    throw buildUnknownBlockTypeError(type, { template, requestedCapability });
  }

  const order =
    section.order === undefined || section.order === null
      ? index
      : Number(section.order);

  if (!Number.isFinite(order)) {
    throw new PortfolioValidationError(`Section order for "${type}" must be a number`, {
      code: "INVALID_SECTION_ORDER",
      details: { blockType: type },
    });
  }

  return {
    type,
    order,
    visible: section.visible === undefined ? true : Boolean(section.visible),
    data: validateSectionData(type, section.data),
  };
}

function normalizeSections(sections, options = {}) {
  const { allowEmpty = true, baselineStoredSections } = options;
  const { isPortfolioLegacySectionCompatEnabled } = require("../../shared/config/portfolioLegacySectionCompat");
  const legacyCompat = require("./legacySectionCompat");
  const useLegacyBaseline =
    isPortfolioLegacySectionCompatEnabled() &&
    Array.isArray(baselineStoredSections) &&
    baselineStoredSections.length >= 0;
  const legacyById = useLegacyBaseline
    ? legacyCompat.buildLegacyBaselineMap(baselineStoredSections)
    : new Map();
  const seenLegacyIds = new Set();

  if (!Array.isArray(sections)) {
    throw new PortfolioValidationError("sections must be an array", {
      code: "INVALID_SECTIONS",
    });
  }

  if (!allowEmpty && sections.length === 0) {
    throw new PortfolioValidationError("sections must contain at least one block", {
      code: "SECTIONS_REQUIRED",
    });
  }

  if (sections.length > MAX_PORTFOLIO_SECTIONS) {
    throw new PortfolioValidationError(
      `sections exceed the maximum of ${MAX_PORTFOLIO_SECTIONS}`,
      {
        code: "SECTION_LIMIT_EXCEEDED",
        details: {
          maxSections: MAX_PORTFOLIO_SECTIONS,
          received: sections.length,
        },
      }
    );
  }

  return sections
    .map((section, index) => {
      if (!legacyCompat.isPlainObject(section)) {
        throw new PortfolioValidationError("Each section must be an object", {
          code: "INVALID_SECTION",
        });
      }
      const id = legacyCompat.sectionIdStr(section);
      const storedLegacy = useLegacyBaseline && id ? legacyById.get(id) : null;
      if (storedLegacy) {
        if (seenLegacyIds.has(id)) {
          throw legacyCompat.legacyCompatError(
            "Duplicate legacy section reference",
            "LEGACY_SECTION_DUPLICATE",
            { sectionId: id }
          );
        }
        seenLegacyIds.add(id);
        const preserved = legacyCompat.prepareLegacyPreservedSection(
          section,
          storedLegacy,
          index,
          PortfolioValidationError
        );
        return { sourceIndex: index, original: section, section: preserved };
      }
      const type = typeof section.type === "string" ? section.type.trim() : "";
      if (useLegacyBaseline && type && !isKnownBlockType(type)) {
        throw buildUnknownBlockTypeError(type, options);
      }
      return {
        sourceIndex: index,
        original: section,
        section: prepareSection(section, index, options),
      };
    })
    .sort((a, b) => {
      return (
        a.section.order - b.section.order || a.sourceIndex - b.sourceIndex
      );
    })
    .map(({ section, original }, index) => {
      const normalized = {
        ...section,
        order: index,
      };
      const existingId = section._id ?? original?._id;
      if (existingId != null) {
        normalized._id = existingId;
      }
      return normalized;
    });
}

function assertExplicitPortfolioSlug(slug) {
  try {
    return assertPublicSlug(slug);
  } catch (err) {
    throw new PortfolioValidationError(err.message, {
      code: err.code || "INVALID_SLUG",
    });
  }
}

function isDuplicateSlugError(err) {
  if (err?.code !== 11000) return false;
  const keys = Object.keys(err.keyPattern || {});
  return keys.length === 1 && keys[0] === "slug";
}

function buildPortfolioCreateDocument(ownerId, template, overrides, sections, slug) {
  return new Portfolio({
    owner: ownerId,
    template,
    title: overrides.title || "",
    businessName: overrides.businessName || "",
    slug: slug || undefined,
    visibility: overrides.visibility || "private",
    hideBranding: overrides.hideBranding || false,
    socialLinks: overrides.socialLinks || {},
    sections,
    createdBy: overrides.createdBy || "user",
    generationModel: overrides.generationModel || "",
    generationVersion: overrides.generationVersion || "",
    generationPromptHash: overrides.generationPromptHash || "",
    themeId: normalizeThemeId(overrides.themeId, template),
    themeTokens: normalizeThemeTokens(overrides.themeTokens),
    layoutMode: normalizeLayoutMode(overrides.layoutMode, template),
    pageBannerDefaults: normalizePageBannerDefaults(overrides.pageBannerDefaults),
    navBrand: normalizeNavBrand(overrides.navBrand),
  });
}

async function finalizePortfolioCreate(ownerId, saved) {
  await planLimits.assertPortfolioCountWithinLimit(ownerId, saved._id);
  try {
    await attachPortfolioToOwnerWorkspace(saved._id, ownerId);
    const linked = await Portfolio.findById(saved._id);
    return linked || saved;
  } catch (provisionErr) {
    logProvisionFailure(ownerId, saved._id, provisionErr);
    return saved;
  }
}

// ─── Create ──────────────────────────────────────────────────────────────────

async function createPortfolio(ownerId, template, overrides = {}) {
  await planLimits.assertCanCreatePortfolio(ownerId);

  const rawSections =
    overrides.sections !== undefined
      ? overrides.sections
      : getDefaultSections(template);
  const sections = normalizeSections(rawSections, {
    template,
    requestedCapability: overrides.requestedCapability,
    allowEmpty: true,
  });

  if (!isPortfolioDefaultSlugEnabled()) {
    const doc = buildPortfolioCreateDocument(ownerId, template, overrides, sections, overrides.slug || undefined);
    const saved = await doc.save();
    return finalizePortfolioCreate(ownerId, saved);
  }

  let explicitSlug;
  const hasExplicitSlug =
    overrides.slug !== undefined && overrides.slug !== null && overrides.slug !== "";

  if (hasExplicitSlug) {
    if (typeof overrides.slug !== "string") {
      throw new PortfolioValidationError("slug must be a string", {
        code: "INVALID_PORTFOLIO_INPUT",
        details: { field: "slug" },
      });
    }
    explicitSlug = assertExplicitPortfolioSlug(overrides.slug);
  }

  const slugCandidates = hasExplicitSlug
    ? [explicitSlug]
    : await buildDefaultSlugCandidates({
        title: overrides.title || "",
        businessName: overrides.businessName || "",
      });

  let lastError;
  for (let attempt = 0; attempt < slugCandidates.length; attempt += 1) {
    const slug = slugCandidates[attempt];
    const doc = buildPortfolioCreateDocument(ownerId, template, overrides, sections, slug);
    try {
      const saved = await doc.save();
      return finalizePortfolioCreate(ownerId, saved);
    } catch (err) {
      lastError = err;
      const canRetryGenerated =
        !hasExplicitSlug && isDuplicateSlugError(err) && attempt < slugCandidates.length - 1;
      if (!canRetryGenerated) {
        throw err;
      }
    }
  }
  throw lastError;
}

async function createAgentPortfolio(ownerId, payload = {}) {
  const { baseTemplate, sections } = payload;

  if (!baseTemplate) {
    throw new PortfolioValidationError("baseTemplate is required", {
      code: "BASE_TEMPLATE_REQUIRED",
    });
  }

  return createPortfolio(ownerId, baseTemplate, {
    ...payload,
    sections: normalizeSections(sections, {
      template: baseTemplate,
      requestedCapability: payload.requestedCapability,
      allowEmpty: false,
    }),
    createdBy: "agent",
  });
}

// ─── Read ────────────────────────────────────────────────────────────────────

async function getPortfolio(id) {
  const existing = await Portfolio.findById(id).lean();
  if (existing) return existing;

  // Legacy collections (portfolios, handymantemplates, healthcaresettings)
  // stay readable until migratePortfolios.js --write copies them.
  return readLegacyPortfolioById(id);
}

async function getPortfolioBySlug(slug) {
  return Portfolio.findOne({ slug }).lean();
}

function isPortfolioAdmin(user) {
  return user?.role === "admin";
}

function logAdminPortfolioEdit(adminUserId, portfolioId, action) {
  console.info(
    JSON.stringify({
      event: "admin_portfolio_edit",
      adminUserId: String(adminUserId),
      portfolioId: String(portfolioId),
      action: String(action),
    })
  );
}

function canViewerAccessPortfolio(portfolio, viewerUserId, options = {}) {
  if (!portfolio) return false;
  if (options.isAdmin) return true;
  if (portfolio.visibility === "public") return true;
  if (!viewerUserId) return false;
  return portfolio.owner?.toString?.() === viewerUserId.toString();
}

function isPrivilegedPortfolioViewer(portfolio, viewerUserId, { isAdmin = false } = {}) {
  if (isAdmin) return true;
  if (!viewerUserId || !portfolio?.owner) return false;
  return portfolio.owner.toString() === viewerUserId.toString();
}

function presentPortfolioToViewer(portfolio, viewerUserId, options = {}) {
  if (!portfolio) return null;
  if (isPrivilegedPortfolioViewer(portfolio, viewerUserId, options)) return portfolio;
  return redactPublicPortfolioDocument(portfolio);
}

async function isActiveDomainMappingForPortfolio(domainHost, portfolioId) {
  const domain = normalizeDomain(domainHost);
  if (!domain || !portfolioId) return false;
  if (!mongoose.Types.ObjectId.isValid(portfolioId)) return false;
  const route = await DomainRoute.findOne({
    domain,
    portfolioId,
    isActive: true,
  })
    .select("_id")
    .lean();
  return !!route;
}

/**
 * @param {string} id portfolio ObjectId
 * @param {string|null|undefined} viewerUserId
 * @param {{ domainHost?: string }} [options] When the SPA runs on a custom domain, the browser calls the API
 *   on a different host (e.g. localhost:5000), so the backend cannot infer the site hostname from `Host`.
 *   The client sends `X-Portfolio-Domain-Host`; if it matches an active DomainRoute for this portfolio, allow read
 *   (same as serving that site on the mapped domain).
 */
async function getPortfolioForViewer(id, viewerUserId, options = {}) {
  const { domainHost, isAdmin = false, user = null } = options;
  const portfolio = await getPortfolio(id);
  if (!portfolio) return null;

  if (user && isAccountTeamsEnabled()) {
    if (await accountAccessService().canUserViewPortfolio(portfolio, user)) return portfolio;
  }

  if (canViewerAccessPortfolio(portfolio, viewerUserId, { isAdmin })) {
    return presentPortfolioToViewer(portfolio, viewerUserId, { isAdmin });
  }
  if (domainHost && (await isActiveDomainMappingForPortfolio(domainHost, id))) {
    return presentPortfolioToViewer(portfolio, viewerUserId, { isAdmin });
  }
  return null;
}

async function getPortfolioBySlugForViewer(slug, viewerUserId, options = {}) {
  const { domainHost, isAdmin = false, user = null } = options;
  const portfolio = await getPortfolioBySlug(slug);
  if (!portfolio) return null;

  if (user && isAccountTeamsEnabled()) {
    if (await accountAccessService().canUserViewPortfolio(portfolio, user)) return portfolio;
  }

  if (canViewerAccessPortfolio(portfolio, viewerUserId, { isAdmin })) {
    return presentPortfolioToViewer(portfolio, viewerUserId, { isAdmin });
  }
  const id = portfolio._id?.toString?.();
  if (domainHost && id && (await isActiveDomainMappingForPortfolio(domainHost, id))) {
    return presentPortfolioToViewer(portfolio, viewerUserId, { isAdmin });
  }
  return null;
}

async function getUserPortfolios(ownerId) {
  return Portfolio.find({ owner: ownerId }).sort({ updatedAt: -1 }).lean();
}

const ADMIN_PORTFOLIO_LIST_MAX_LIMIT = 100;

async function listPortfoliosForAdmin({ page = 1, limit = 50 } = {}) {
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
  const safeLimit =
    Number.isFinite(limit) && limit > 0
      ? Math.min(ADMIN_PORTFOLIO_LIST_MAX_LIMIT, Math.floor(limit))
      : 50;
  const skip = (safePage - 1) * safeLimit;

  const [docs, total] = await Promise.all([
    Portfolio.find({})
      .select("_id owner template title visibility updatedAt")
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    Portfolio.countDocuments({}),
  ]);

  return {
    portfolios: docs.map((doc) => ({
      id: doc._id,
      ownerId: doc.owner,
      type: doc.template,
      title: doc.title,
      visibility: doc.visibility,
      updatedAt: doc.updatedAt,
    })),
    page: safePage,
    limit: safeLimit,
    total,
    totalPages: total ? Math.ceil(total / safeLimit) : 0,
  };
}

async function getPublicPortfolios(template) {
  const filter = { visibility: "public" };
  if (template) filter.template = template;
  let query = Portfolio.find(filter).sort({ updatedAt: -1 });
  if (isPublicPortfolioPrivacyEnabled()) {
    query = query.limit(PUBLIC_PORTFOLIO_LIST_MAX);
  }
  const rows = await query.lean();
  return rows.map((row) => redactPublicPortfolioDocument(row));
}

function plainPortfolio(doc) {
  if (!doc) return null;
  return typeof doc.toObject === "function" ? doc.toObject() : doc;
}

function profileSnapshot(doc) {
  const plain = plainPortfolio(doc);
  if (!plain || !plain._id) return null;
  return {
    profile: buildBusinessProfile(plain),
    contact: publishedContact(plain),
  };
}

function emitProfileChange(before, after) {
  const nextDoc = plainPortfolio(after);
  if (!nextDoc || !nextDoc.owner) return;
  const prev = profileSnapshot(before);
  const next = profileSnapshot(nextDoc);
  if (JSON.stringify(prev) === JSON.stringify(next)) return;
  notifyBusinessProfileUpdated({
    ownerId: nextDoc.owner,
    siteId: nextDoc._id,
    profile: next.profile,
    contact: next.contact,
    updatedAt: new Date(),
  });
}

/**
 * Ensure the authenticated user owns the portfolio. Used for all mutating routes.
 * @returns {{ ok: true } | { ok: false, status: number, error: string }}
 */
async function assertPortfolioOwner(portfolioId, userId, { isAdmin = false, user = null } = {}) {
  if (!userId) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  if (isAccountTeamsEnabled() && user) {
    const teamsResult = await accountAccessService().assertPortfolioMutationAccess(portfolioId, user, {
      isAdmin,
    });
    if (teamsResult) return teamsResult;
  }
  const doc = await Portfolio.findById(portfolioId).select("owner").lean();
  if (!doc) {
    return { ok: false, status: 404, error: "Portfolio not found" };
  }
  const ownerStr = doc.owner?.toString();
  const userStr = userId.toString();
  const isOwner = ownerStr === userStr;
  if (!isOwner && !isAdmin) {
    return { ok: false, status: 403, error: "Forbidden" };
  }
  return { ok: true, isOwner };
}

// ─── Update base fields ─────────────────────────────────────────────────────

async function updatePortfolio(id, updates, options = {}) {
  if (isSiteDraftsEnabled()) {
    const draft = await portfolioDraftService.updateDraftPortfolio(id, updates, options);
    if (!draft) return null;
    return portfolioDraftService.draftMutationPortfolioResponse(draft);
  }

  if (isPortfolioEditPrevalidationEnabled()) {
    const current = await Portfolio.findById(id).lean();
    if (!current) return null;
    updates = await applyPortfolioSettingsValidation(id, updates, current, {
      mcp: Boolean(options.mcp),
    });
  }

  const allowed = [
    "title",
    "slug",
    "visibility",
    "hideBranding",
    "socialLinks",
    "sections",
    "themeId",
    "themeTokens",
    "layoutMode",
    "pageBannerDefaults",
    "navBrand",
    "subUserSettings",
  ];
  const sanitized = {};
  for (const key of allowed) {
    if (updates[key] !== undefined) sanitized[key] = updates[key];
  }

  if (sanitized.subUserSettings !== undefined) {
    sanitized.subUserSettings = normalizeSubUserSettings(sanitized.subUserSettings);
  }

  if (sanitized.sections !== undefined) {
    const legacyCompat = isPortfolioLegacySectionCompatEnabled();
    const current = await Portfolio.findById(id).select(
      legacyCompat ? "template sections" : "template"
    );
    if (!current) return null;
    sanitized.sections = normalizeSections(sanitized.sections, {
      template: current.template,
      requestedCapability: updates.requestedCapability,
      allowEmpty: true,
      baselineStoredSections: legacyCompat ? current.sections : undefined,
    });
    if (sanitized.themeId !== undefined) {
      sanitized.themeId = normalizeThemeId(sanitized.themeId, current.template);
    }
    if (sanitized.themeTokens !== undefined) {
      sanitized.themeTokens = normalizeThemeTokens(sanitized.themeTokens);
    }
    if (sanitized.layoutMode !== undefined) {
      sanitized.layoutMode = normalizeLayoutMode(sanitized.layoutMode, current.template);
    }
    if (sanitized.pageBannerDefaults !== undefined) {
      sanitized.pageBannerDefaults = normalizePageBannerDefaults(sanitized.pageBannerDefaults);
    }
  } else if (
    sanitized.themeId !== undefined ||
    sanitized.themeTokens !== undefined ||
    sanitized.layoutMode !== undefined ||
    sanitized.pageBannerDefaults !== undefined
  ) {
    const current = await Portfolio.findById(id).select("template");
    if (!current) return null;
    if (sanitized.themeId !== undefined) {
      sanitized.themeId = normalizeThemeId(sanitized.themeId, current.template);
    }
    if (sanitized.themeTokens !== undefined) {
      sanitized.themeTokens = normalizeThemeTokens(sanitized.themeTokens);
    }
    if (sanitized.layoutMode !== undefined) {
      sanitized.layoutMode = normalizeLayoutMode(sanitized.layoutMode, current.template);
    }
    if (sanitized.pageBannerDefaults !== undefined) {
      sanitized.pageBannerDefaults = normalizePageBannerDefaults(sanitized.pageBannerDefaults);
    }
  }

  if (sanitized.navBrand !== undefined) {
    sanitized.navBrand = normalizeNavBrand(sanitized.navBrand);
  }

  const touchesProfile = ["title", "sections", "themeTokens", "pageBannerDefaults"].some(
    (key) => sanitized[key] !== undefined
  );
  const before = touchesProfile ? await Portfolio.findById(id).lean() : null;
  if (sanitized.visibility !== undefined) {
    sanitized.visibilitySetByOwner = true;
  }
  const updated = await Portfolio.findByIdAndUpdate(id, { $set: sanitized }, { new: true });
  if (before && updated) emitProfileChange(before, updated);
  return updated;
}

// ─── Section-level operations ────────────────────────────────────────────────

async function updateSection(portfolioId, sectionId, data) {
  if (isSiteDraftsEnabled()) {
    const draft = await portfolioDraftService.updateDraftSection(portfolioId, sectionId, data);
    if (!draft) return null;
    return portfolioDraftService.draftMutationPortfolioResponse(draft);
  }

  const portfolio = await Portfolio.findById(portfolioId);
  if (!portfolio) return null;

  const section = portfolio.sections.id(sectionId);
  if (!section) return null;

  section.data = validateSectionData(section.type, data);
  const before = portfolio.toObject();
  const saved = await portfolio.save();
  emitProfileChange(before, saved);
  return saved;
}

async function addSection(portfolioId, blockType, data, order, options = {}) {
  if (isSiteDraftsEnabled()) {
    const draft = await portfolioDraftService.addDraftSection(
      portfolioId,
      blockType,
      data,
      order,
      options
    );
    if (!draft) return null;
    return portfolioDraftService.draftMutationPortfolioResponse(draft);
  }

  const portfolio = await Portfolio.findById(portfolioId);
  if (!portfolio) return null;

  const nextOrder =
    order === undefined || order === null
      ? portfolio.sections.reduce((max, s) => Math.max(max, s.order), -1) + 1
      : order;

  const section = prepareSection(
    { type: blockType, order: nextOrder, data, visible: true },
    nextOrder,
    {
      template: portfolio.template,
      requestedCapability: options.requestedCapability,
    }
  );

  const before = portfolio.toObject();
  const legacyBaseline = isPortfolioLegacySectionCompatEnabled()
    ? portfolio.sections.map((s) => (s.toObject ? s.toObject() : s))
    : undefined;
  portfolio.sections.push(section);
  portfolio.sections = normalizeSections(portfolio.sections, {
    template: portfolio.template,
    allowEmpty: true,
    baselineStoredSections: legacyBaseline,
  });
  const saved = await portfolio.save();
  emitProfileChange(before, saved);
  return saved;
}

async function removeSection(portfolioId, sectionId) {
  if (isSiteDraftsEnabled()) {
    const draft = await portfolioDraftService.removeDraftSection(portfolioId, sectionId);
    if (!draft) return null;
    return portfolioDraftService.draftMutationPortfolioResponse(draft);
  }

  const before = await Portfolio.findById(portfolioId).lean();
  const updated = await Portfolio.findByIdAndUpdate(
    portfolioId,
    { $pull: { sections: { _id: sectionId } } },
    { new: true }
  );
  if (before && updated) emitProfileChange(before, updated);
  return updated;
}

async function reorderSections(portfolioId, orderedIds) {
  if (isSiteDraftsEnabled()) {
    const draft = await portfolioDraftService.reorderDraftSections(portfolioId, orderedIds);
    if (!draft) return null;
    return portfolioDraftService.draftMutationPortfolioResponse(draft);
  }

  const portfolio = await Portfolio.findById(portfolioId);
  if (!portfolio) return null;

  if (isPortfolioEditPrevalidationEnabled()) {
    assertFullSectionReorder(orderedIds, portfolio.sections);
  }

  const sectionMap = new Map();
  for (const s of portfolio.sections) {
    sectionMap.set(s._id.toString(), s);
  }

  orderedIds.forEach((id, index) => {
    const section = sectionMap.get(id);
    if (section) section.order = index;
  });

  portfolio.sections.sort((a, b) => a.order - b.order);
  return portfolio.save();
}

// ─── Toggle helpers ──────────────────────────────────────────────────────────

async function toggleVisibility(id) {
  if (isSiteDraftsEnabled()) {
    const result = await portfolioDraftService.toggleDraftVisibility(id);
    if (!result) return null;

    // Public access reads the live Portfolio document; visibility is a go-live control,
    // not draft-only content — keep draft and live in sync without requiring publish.
    const doc = await Portfolio.findById(id).select(
      "visibility owner template publishedVersionNumber"
    );
    if (!doc) return null;

    const before = doc.toObject();
    doc.visibility = result.visibility;
    doc.visibilitySetByOwner = true;
    const saved = await doc.save();
    if (shouldNotifySitePublished(before, saved) && saved.owner) {
      notifySitePublished({ ownerId: saved.owner, siteId: saved._id, publishedAt: new Date() });
    }
    return { _id: saved._id, visibility: saved.visibility, draft: result.draft };
  }

  const doc = await Portfolio.findById(id).select("visibility owner template publishedVersionNumber");
  if (!doc) return null;

  const before = doc.toObject();
  doc.visibility = doc.visibility === "public" ? "private" : "public";
  doc.visibilitySetByOwner = true;
  const saved = await doc.save();
  if (shouldNotifySitePublished(before, saved) && saved.owner) {
    notifySitePublished({ ownerId: saved.owner, siteId: saved._id, publishedAt: new Date() });
  }
  return { _id: saved._id, visibility: saved.visibility };
}

async function toggleBranding(id) {
  if (isSiteDraftsEnabled()) {
    return portfolioDraftService.toggleDraftBranding(id);
  }

  const doc = await Portfolio.findById(id).select("hideBranding");
  if (!doc) return null;

  doc.hideBranding = !doc.hideBranding;
  await doc.save();
  return { _id: doc._id, hideBranding: doc.hideBranding };
}

// ─── Delete ──────────────────────────────────────────────────────────────────

async function deletePortfolio(id) {
  const doc = await Portfolio.findByIdAndDelete(id);
  if (!doc) return null;

  await portfolioDraftService.deleteDraftAndVersionsForSite(id);

  try {
    await deleteManyByPrefix(`portfolios/${id}/`);
  } catch (err) {
    console.error("[deletePortfolio] S3 prefix cleanup failed:", err?.message || err);
  }

  return { _id: doc._id };
}

module.exports = {
  MAX_PORTFOLIO_SECTIONS,
  MAX_SECTION_DATA_BYTES,
  MAX_THEME_TOKENS_BYTES,
  shouldNotifySitePublished,
  PortfolioValidationError,
  getClosestKnownBlocks,
  normalizeSections,
  prepareSection,
  validateSectionData,
  normalizeThemeId,
  normalizeThemeTokens,
  normalizePageBannerDefaults,
  normalizeNavBrand,
  normalizeSubUserSettings,
  normalizeLayoutMode,
  plainPortfolio,
  profileSnapshot,
  createAgentPortfolio,
  createPortfolio,
  getPortfolio,
  getPortfolioBySlug,
  getPortfolioForViewer,
  getPortfolioBySlugForViewer,
  isPrivilegedPortfolioViewer,
  presentPortfolioToViewer,
  getUserPortfolios,
  getPublicPortfolios,
  listPortfoliosForAdmin,
  isPortfolioAdmin,
  logAdminPortfolioEdit,
  canViewerAccessPortfolio,
  assertPortfolioOwner,
  updatePortfolio,
  updateSection,
  addSection,
  removeSection,
  reorderSections,
  toggleVisibility,
  toggleBranding,
  deletePortfolio,
};
