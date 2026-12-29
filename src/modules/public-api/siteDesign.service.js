const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isMcpSiteDesignSettingsEnabled } = require("../../shared/config/mcpSiteDesignSettings");
const { isMcpPreEditVersionEnabled } = require("../../shared/config/mcpPreEditVersion");
const { validateCssColor } = require("../site-export/themeColorValidation");
const { assertNoForbiddenKeysDeep, SectionDataValidationError } = require("../portfolios/sectionDataAllowlist");
const {
  buildMcpDraftWriteContext,
  assertMcpOwnedSite,
  ensureMcpDraftAfterValidation,
  recordMcpDraftVersion,
  maybeSavePreEditVersion,
  withMcpVersionFields,
} = require("./mcpDraftWriteHelpers");

/** Keys from frontend PortfolioNavBrand.jsx NAV_BRAND_ICON_OPTIONS */
const NAV_BRAND_ICON_KEYS = new Set([
  "FaBriefcase",
  "FaLaptopCode",
  "FaCode",
  "FaPalette",
  "FaRocket",
  "FaGraduationCap",
  "FaChartLine",
  "MdOutlineAnalytics",
  "FaCamera",
  "FaMicrophone",
  "FaPenNib",
  "FaHeart",
  "FaGlobe",
  "FaUser",
  "MdOutlineWorkspaces",
  "HiOutlineSparkles",
  "FaTooth",
  "FaHospital",
  "MdLocalHospital",
  "FaHouseMedical",
  "FaHospitalUser",
  "MdMedicalServices",
  "FaStethoscope",
  "FaKitMedical",
  "FaUserDoctor",
  "FaBriefcaseMedical",
  "FaWrench",
  "FaScrewdriverWrench",
  "FaHammer",
  "FaPumpSoap",
  "FaBrush",
]);

const MCP_NAV_BRAND_PATCH_KEYS = new Set([
  "mode",
  "iconKey",
  "initialsText",
  "initialsFill",
  "initialsBgColor",
]);

const MCP_NAV_BRAND_FORBIDDEN_KEYS = new Set(["initialsBgImageUrl"]);

class SiteDesignError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "SiteDesignError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const designErrors = {
  notFound: () => new SiteDesignError(404, "not_found", "Site not found"),
  validation: (message, details) =>
    new SiteDesignError(400, "validation_error", message, details),
  draftsRequired: () =>
    new SiteDesignError(403, "DRAFTS_REQUIRED", "Site drafts must be enabled for design updates"),
  internal: (message) => new SiteDesignError(500, "internal_error", message),
};

function assertSiteDesignReadEnabled() {
  if (!isMcpSiteDesignSettingsEnabled()) {
    throw designErrors.notFound();
  }
}

function assertSiteDesignWriteEnabled() {
  assertSiteDesignReadEnabled();
  if (!isSiteDraftsEnabled()) {
    throw designErrors.draftsRequired();
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function currentDesignState(ownerView) {
  const template = ownerView.published?.template || null;
  if (ownerView.hasDraft && ownerView.draft) {
    return {
      template,
      layoutMode: ownerView.draft.layoutMode || "auto",
      navBrand: portfolioService.normalizeNavBrand(ownerView.draft.navBrand),
      dataSource: "draft",
      draftMode: true,
    };
  }
  return {
    template,
    layoutMode: ownerView.published?.layoutMode || "auto",
    navBrand: portfolioService.normalizeNavBrand(ownerView.published?.navBrand),
    dataSource: "published",
    draftMode: false,
  };
}

function rejectUnknownNavBrandKeys(patch) {
  for (const key of Object.keys(patch)) {
    if (MCP_NAV_BRAND_FORBIDDEN_KEYS.has(key)) {
      throw designErrors.validation("navBrand field is not allowed via MCP", { field: key });
    }
    if (!MCP_NAV_BRAND_PATCH_KEYS.has(key)) {
      throw designErrors.validation("Unknown navBrand field", { field: key });
    }
  }
}

function validateNavBrandPatch(patch) {
  if (!isPlainObject(patch)) {
    throw designErrors.validation("navBrand must be an object", { field: "navBrand" });
  }
  try {
    assertNoForbiddenKeysDeep(patch);
  } catch (err) {
    if (err instanceof SectionDataValidationError) {
      throw designErrors.validation(err.message || "Invalid navBrand key", { field: "navBrand" });
    }
    throw err;
  }
  rejectUnknownNavBrandKeys(patch);

  if (patch.mode !== undefined && !["none", "icon", "initials"].includes(patch.mode)) {
    throw designErrors.validation("Invalid navBrand mode", { field: "mode" });
  }
  if (patch.iconKey !== undefined) {
    const key = typeof patch.iconKey === "string" ? patch.iconKey.trim() : "";
    if (key && !NAV_BRAND_ICON_KEYS.has(key)) {
      throw designErrors.validation("Unknown icon key", { field: "iconKey" });
    }
  }
  if (patch.initialsText !== undefined) {
    const text = typeof patch.initialsText === "string" ? patch.initialsText : "";
    if (text.trim().length > 2) {
      throw designErrors.validation("initialsText must be at most 2 characters", {
        field: "initialsText",
      });
    }
  }
  if (patch.initialsFill !== undefined && patch.initialsFill !== "color") {
    throw designErrors.validation("Picture background is not supported via MCP", {
      field: "initialsFill",
    });
  }
  if (patch.initialsBgColor !== undefined) {
    const raw = patch.initialsBgColor;
    if (raw !== null && typeof raw !== "string") {
      throw designErrors.validation("Invalid color value", { field: "initialsBgColor" });
    }
    if (raw !== null && raw !== "") {
      const validated = validateCssColor(raw);
      if (!validated) {
        throw designErrors.validation("Invalid color value", { field: "initialsBgColor" });
      }
      patch.initialsBgColor = validated;
    }
  }
}

function mergeNavBrandPatch(current, patch) {
  const merged = { ...portfolioService.normalizeNavBrand(current), ...patch };
  if (
    patch.initialsBgColor !== undefined ||
    (patch.mode === "initials" && patch.initialsFill === undefined)
  ) {
    if (patch.initialsBgColor !== undefined || patch.mode === "initials") {
      merged.initialsFill = "color";
    }
  }
  if (patch.initialsBgColor !== undefined) {
    merged.initialsFill = "color";
  }
  merged.initialsBgImageUrl = "";
  return portfolioService.normalizeNavBrand(merged);
}

async function getSiteDesign({ auth, siteId, onlySiteId }) {
  assertSiteDesignReadEnabled();
  const ownerId = auth.user._id;
  await assertMcpOwnedSite({ ownerId, siteId, onlySiteId, errors: designErrors });

  const ownerView = await portfolioDraftService.getOwnerDraft(siteId);
  if (!ownerView?.published) {
    throw designErrors.notFound();
  }

  const state = currentDesignState(ownerView);
  return {
    siteId: String(siteId),
    template: state.template,
    layoutMode: state.layoutMode,
    navBrand: state.navBrand,
    dataSource: state.dataSource,
    draftMode: state.draftMode,
  };
}

async function updateSiteDesign({ auth, siteId, layoutMode, navBrand, onlySiteId }) {
  assertSiteDesignWriteEnabled();
  const ownerId = auth.user._id;
  await assertMcpOwnedSite({ ownerId, siteId, onlySiteId, errors: designErrors });

  const hasLayout = layoutMode !== undefined && layoutMode !== null && String(layoutMode).trim() !== "";
  const hasNavBrand = navBrand !== undefined && navBrand !== null;
  if (!hasLayout && !hasNavBrand) {
    throw designErrors.validation("No design changes requested", { field: "request" });
  }

  const ownerView = await portfolioDraftService.getOwnerDraft(siteId);
  if (!ownerView?.published) {
    throw designErrors.notFound();
  }

  const state = currentDesignState(ownerView);
  const template = state.template;

  const updates = {};

  if (hasLayout) {
    if (template !== "agent") {
      throw designErrors.validation(
        "layoutMode can only be changed for the agent template",
        { field: "layoutMode" }
      );
    }
    try {
      updates.layoutMode = portfolioService.normalizeLayoutMode(layoutMode, template);
    } catch (err) {
      throw designErrors.validation(err.message || "Invalid layoutMode", {
        field: "layoutMode",
        ...(err.details && typeof err.details === "object" ? err.details : {}),
      });
    }
  }

  if (hasNavBrand) {
    validateNavBrandPatch(navBrand);
    updates.navBrand = mergeNavBrandPatch(state.navBrand, navBrand);
  }

  const ctx = buildMcpDraftWriteContext(auth, siteId);
  await ensureMcpDraftAfterValidation(siteId, ctx.draftSource, portfolioDraftService, designErrors);
  const previousVersionNumber = await maybeSavePreEditVersion(ctx, portfolioDraftService, designErrors);

  const saved = await portfolioDraftService.updateDraftPortfolio(siteId, updates);
  if (!saved) {
    throw designErrors.internal("Could not update site draft");
  }

  const versionNumber = await recordMcpDraftVersion(ctx, portfolioDraftService);
  const plain = saved.toObject ? saved.toObject() : saved;

  const base = {
    siteId: String(siteId),
    template,
    layoutMode: plain.layoutMode || "auto",
    navBrand: portfolioService.normalizeNavBrand(plain.navBrand),
  };
  if (!isMcpPreEditVersionEnabled()) {
    return {
      ...base,
      versionNumber,
      draftOnly: true,
    };
  }
  return withMcpVersionFields({ ...base, draftOnly: true }, { previousVersionNumber, versionNumber });
}

module.exports = {
  SiteDesignError,
  NAV_BRAND_ICON_KEYS,
  getSiteDesign,
  updateSiteDesign,
};