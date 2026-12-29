const { isPublicPortfolioPrivacyEnabled } = require("../../shared/config/publicPortfolioPrivacy");
const {
  redactPublicPortfolioDocument: redactLegacyPublicPortfolioDocument,
} = require("../../shared/publicTestimonials");
const { scrubPublicSectionData } = require("../../shared/publicDataScrub");
const { assertOptionalQueryString } = require("../../shared/publicBulkReadPrivacy");
const { UNIFIED_SITE_TEMPLATES } = require("./models/componentRegistry");
const { createRateLimiter, clientIp } = require("../../shared/middleware/rateLimit");

const PUBLIC_PORTFOLIO_LIST_MAX = 100;

const INTERNAL_DOC_KEYS = [
  "account",
  "generationModel",
  "generationPromptHash",
  "visibilitySetByOwner",
  "__v",
];

class PublicPortfolioQueryError extends Error {
  constructor() {
    super("Invalid request");
    this.status = 400;
  }
}

function assertPublicListTemplateQuery(template) {
  if (!isPublicPortfolioPrivacyEnabled()) {
    if (template === undefined || template === null || template === "") return null;
    return typeof template === "string" ? template : template;
  }
  let normalized;
  try {
    normalized = assertOptionalQueryString(template);
  } catch (_err) {
    throw new PublicPortfolioQueryError();
  }
  if (normalized === undefined || normalized === null || normalized === "") {
    return null;
  }
  if (!UNIFIED_SITE_TEMPLATES.includes(normalized)) {
    throw new PublicPortfolioQueryError();
  }
  return normalized;
}

function assertPublicListQuery(query = {}) {
  if (isPublicPortfolioPrivacyEnabled()) {
    for (const key of Object.keys(query)) {
      if (key !== "template") {
        throw new PublicPortfolioQueryError();
      }
    }
  }
  return assertPublicListTemplateQuery(query.template);
}

function scrubPublicPortfolioSection(section) {
  if (!section || typeof section !== "object") return section;
  const plain =
    typeof section.toObject === "function" ? section.toObject() : { ...section };
  const next = { ...plain };
  if (plain.data !== undefined) {
    next.data = scrubPublicSectionData(plain.data);
  }
  return next;
}

function redactPublicPortfolioDocument(portfolio) {
  if (!portfolio) return portfolio;
  if (!isPublicPortfolioPrivacyEnabled()) {
    return redactLegacyPublicPortfolioDocument(portfolio);
  }

  let doc = redactLegacyPublicPortfolioDocument(portfolio);
  if (doc.pageBannerDefaults !== undefined) {
    doc.pageBannerDefaults = scrubPublicSectionData(doc.pageBannerDefaults);
  }
  if (Array.isArray(doc.sections)) {
    doc.sections = doc.sections
      .filter((section) => section && section.visible !== false)
      .map(scrubPublicPortfolioSection);
  }
  for (const key of INTERNAL_DOC_KEYS) {
    delete doc[key];
  }
  return doc;
}

const publicPortfolioListIpLimit = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  name: "public_portfolio_list_ip",
  keyFn: clientIp,
});

function publicPortfolioListRateLimit(req, res, next) {
  if (!isPublicPortfolioPrivacyEnabled()) {
    return next();
  }
  return publicPortfolioListIpLimit(req, res, next);
}

module.exports = {
  PUBLIC_PORTFOLIO_LIST_MAX,
  PublicPortfolioQueryError,
  assertPublicListTemplateQuery,
  assertPublicListQuery,
  scrubPublicSectionData,
  redactPublicPortfolioDocument,
  publicPortfolioListRateLimit,
  publicPortfolioListIpLimit,
};
