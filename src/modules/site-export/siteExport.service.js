const Portfolio = require("../portfolios/models/Portfolio");
const portfolioDraftService = require("../portfolios/portfolioDraft.service");
const portfolioService = require("../portfolios/portfolio.service");
const { assertCodeExportEnabled } = require("../../shared/config/featureCodeExport");
const { buildExportZip, safeExportFilenameSlug } = require("./exportSite");

class SiteExportError extends Error {
  constructor(message, { status = 400, code = "validation_error" } = {}) {
    super(message);
    this.name = "SiteExportError";
    this.status = status;
    this.code = code;
  }
}

function parseExportQuery(query) {
  const source = query.source === undefined ? "published" : String(query.source);
  const format = query.format === undefined ? "zip" : String(query.format);

  if (source !== "draft" && source !== "published") {
    throw new SiteExportError("Invalid source; use draft or published", {
      status: 400,
      code: "invalid_query",
    });
  }
  if (format !== "zip") {
    throw new SiteExportError("Invalid format; only zip is supported", {
      status: 400,
      code: "invalid_query",
    });
  }
  return { source, format };
}

async function loadExportPayload(portfolioId, source) {
  const published = await Portfolio.findById(portfolioId).lean();
  if (!published) return null;

  if (source === "published") {
    return {
      title: published.title,
      slug: published.slug,
      sections: published.sections,
      socialLinks: published.socialLinks,
      themeId: published.themeId || "",
      themeTokens:
        published.themeTokens && typeof published.themeTokens === "object"
          ? published.themeTokens
          : {},
    };
  }

  const draftView = await portfolioDraftService.getOwnerDraft(portfolioId);
  if (draftView?.hasDraft && draftView.draft) {
    return {
      title: draftView.draft.title ?? published.title,
      slug: draftView.draft.slug ?? published.slug,
      sections: draftView.draft.sections,
      socialLinks: draftView.draft.socialLinks ?? published.socialLinks,
      themeId: draftView.draft.themeId ?? published.themeId ?? "",
      themeTokens:
        draftView.draft.themeTokens && typeof draftView.draft.themeTokens === "object"
          ? draftView.draft.themeTokens
          : published.themeTokens && typeof published.themeTokens === "object"
            ? published.themeTokens
            : {},
    };
  }

  return {
    title: published.title,
    slug: published.slug,
    sections: published.sections,
    socialLinks: published.socialLinks,
    themeId: published.themeId || "",
    themeTokens:
      published.themeTokens && typeof published.themeTokens === "object"
        ? published.themeTokens
        : {},
  };
}

async function exportPortfolioZip({
  portfolioId,
  ownerId,
  isAdmin,
  user,
  source: sourceParam,
}) {
  assertCodeExportEnabled();
  const { source } = parseExportQuery({ source: sourceParam, format: "zip" });

  const access = await portfolioService.assertPortfolioOwner(portfolioId, ownerId, {
    isAdmin,
    user,
  });
  if (!access.ok) {
    if (access.status === 404 || access.status === 403) {
      throw new SiteExportError("Portfolio not found", { status: 404, code: "not_found" });
    }
    throw new SiteExportError(access.error || "Unauthorized", {
      status: access.status || 401,
      code: "unauthorized",
    });
  }

  const payload = await loadExportPayload(portfolioId, source);
  if (!payload) {
    throw new SiteExportError("Portfolio not found", { status: 404, code: "not_found" });
  }

  const zip = buildExportZip(payload);
  const filename = `${safeExportFilenameSlug(payload.slug, payload.title)}-site.zip`;

  return { zip, filename };
}

module.exports = {
  SiteExportError,
  parseExportQuery,
  exportPortfolioZip,
  buildExportZip,
  loadExportPayload,
};