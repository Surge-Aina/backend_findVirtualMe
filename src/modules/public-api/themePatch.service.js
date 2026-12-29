const mongoose = require("mongoose");
const portfolioService = require("../portfolios/portfolio.service");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const { ALLOWED_THEMES } = require("../portfolios/agentPortfolioGenerator.service");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isMcpThemePatchEnabled } = require("../../shared/config/mcpThemePatch");
const { isMcpPreEditVersionEnabled } = require("../../shared/config/mcpPreEditVersion");
const {
  validateCssColor,
  normalizeThemeTokenOverrides,
} = require("../site-export/themeColorValidation");
const {
  buildMcpDraftWriteContext,
  assertMcpOwnedSite,
  ensureMcpDraftAfterValidation,
  recordMcpDraftVersion,
  maybeSavePreEditVersion,
  withMcpVersionFields,
} = require("./mcpDraftWriteHelpers");
const {
  assertNoForbiddenKeysDeep,
  SectionDataValidationError,
} = require("../portfolios/sectionDataAllowlist");

const CANONICAL_COLOR_KEYS = new Set([
  "page",
  "panel",
  "text",
  "muted",
  "accent",
  "accentStrong",
  "border",
]);

class ThemePatchError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "ThemePatchError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const themeErrors = {
  notFound: () => new ThemePatchError(404, "not_found", "Site not found"),
  validation: (message, details) =>
    new ThemePatchError(400, "validation_error", message, details),
  internal: (message) => new ThemePatchError(500, "internal_error", message),
};

function assertThemePatchEnabled() {
  if (!isMcpThemePatchEnabled()) {
    throw themeErrors.notFound();
  }
  if (!isSiteDraftsEnabled()) {
    throw new ThemePatchError(
      403,
      "DRAFTS_REQUIRED",
      "Site drafts must be enabled for theme patches"
    );
  }
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function currentThemeState(ownerView) {
  if (ownerView.hasDraft && ownerView.draft) {
    return {
      themeId: ownerView.draft.themeId || "",
      themeTokens: ownerView.draft.themeTokens || {},
    };
  }
  return {
    themeId: ownerView.published?.themeId || "",
    themeTokens: ownerView.published?.themeTokens || {},
  };
}

function validateThemePatchRequest({ themeId, colors, resetColors }) {
  const hasThemeId = themeId !== undefined && themeId !== null && String(themeId).trim() !== "";
  const hasReset = resetColors === true;
  const hasColors = colors !== undefined && colors !== null;

  if (!hasThemeId && !hasReset && !hasColors) {
    throw themeErrors.validation("No theme changes requested", { field: "request" });
  }

  let nextThemeId;
  if (hasThemeId) {
    const cleaned = String(themeId).trim();
    if (!ALLOWED_THEMES.includes(cleaned)) {
      throw themeErrors.validation("Unknown theme id", { field: "themeId" });
    }
    nextThemeId = cleaned;
  }

  let nextTokens;
  if (hasReset) {
    nextTokens = {};
  } else {
    nextTokens = undefined;
  }

  if (hasColors) {
    if (!isPlainObject(colors)) {
      throw themeErrors.validation("colors must be an object", { field: "colors" });
    }
    try {
      assertNoForbiddenKeysDeep(colors);
    } catch (err) {
      if (err instanceof SectionDataValidationError) {
        throw themeErrors.validation("Invalid color key", { field: "colors" });
      }
      throw err;
    }
    const patch = {};
    for (const key of Object.keys(colors)) {
      if (!CANONICAL_COLOR_KEYS.has(key)) {
        throw themeErrors.validation("Unknown color key", { field: "colors" });
      }
      const raw = colors[key];
      if (raw === null) {
        patch[key] = null;
        continue;
      }
      if (typeof raw !== "string") {
        throw themeErrors.validation("Invalid color value", { field: key });
      }
      const validated = validateCssColor(raw);
      if (!validated) {
        throw themeErrors.validation("Invalid color value", { field: key });
      }
      patch[key] = validated;
    }
    if (!hasReset && Object.keys(patch).length === 0 && !hasThemeId) {
      throw themeErrors.validation("No theme changes requested", { field: "colors" });
    }
    return { nextThemeId, colorPatch: patch, clearAllColors: hasReset };
  }

  if (hasReset && !hasThemeId) {
    return { nextThemeId: undefined, colorPatch: null, clearAllColors: true };
  }

  return { nextThemeId, colorPatch: null, clearAllColors: hasReset };
}

function mergeThemeTokens(baseTokens, colorPatch, clearAllColors) {
  let merged = clearAllColors ? {} : { ...normalizeThemeTokenOverrides(baseTokens) };
  if (!colorPatch) {
    return merged;
  }
  for (const [key, value] of Object.entries(colorPatch)) {
    if (value === null) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

async function updateSiteTheme({ auth, siteId, themeId, colors, resetColors, onlySiteId }) {
  assertThemePatchEnabled();
  const ownerId = auth.user._id;
  await assertMcpOwnedSite({ ownerId, siteId, onlySiteId, errors: themeErrors });

  const ownerView = await portfolioDraftService.getOwnerDraft(siteId);
  if (!ownerView?.published) {
    throw themeErrors.notFound();
  }
  if (ownerView.published.template !== "agent") {
    throw themeErrors.validation(
      "Live color customization currently applies only to the agent template",
      { field: "template" }
    );
  }

  const { nextThemeId, colorPatch, clearAllColors } = validateThemePatchRequest({
    themeId,
    colors,
    resetColors,
  });

  const current = currentThemeState(ownerView);
  const mergedTokens =
    colorPatch !== null || clearAllColors
      ? mergeThemeTokens(current.themeTokens, colorPatch, clearAllColors)
      : undefined;

  let normalizedTokens;
  if (mergedTokens !== undefined) {
    try {
      normalizedTokens = portfolioService.normalizeThemeTokens(mergedTokens);
    } catch (err) {
      throw themeErrors.validation(err.message || "Invalid theme tokens", { field: "colors" });
    }
  }

  const updates = {};
  if (nextThemeId !== undefined) {
    updates.themeId = nextThemeId;
  }
  if (normalizedTokens !== undefined) {
    updates.themeTokens = normalizedTokens;
  }

  if (Object.keys(updates).length === 0) {
    throw themeErrors.validation("No theme changes requested", { field: "request" });
  }

  const ctx = buildMcpDraftWriteContext(auth, siteId);
  await ensureMcpDraftAfterValidation(siteId, ctx.draftSource, portfolioDraftService, themeErrors);
  const previousVersionNumber = await maybeSavePreEditVersion(ctx, portfolioDraftService, themeErrors);

  const saved = await portfolioDraftService.updateDraftPortfolio(siteId, updates);
  if (!saved) {
    throw themeErrors.internal("Could not update site draft");
  }

  const versionNumber = await recordMcpDraftVersion(ctx, portfolioDraftService);

  const plain = saved.toObject ? saved.toObject() : saved;
  const base = {
    siteId: String(siteId),
    themeId: plain.themeId || current.themeId,
    themeTokens: normalizeThemeTokenOverrides(plain.themeTokens || {}),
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
  ThemePatchError,
  updateSiteTheme,
};