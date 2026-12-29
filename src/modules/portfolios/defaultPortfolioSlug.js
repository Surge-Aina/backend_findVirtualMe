const crypto = require("crypto");
const Portfolio = require("./models/Portfolio");
const PortfolioDraft = require("./models/PortfolioDraft");
const { assertPublicSlug } = require("../public-api/siteSettingsValidation");
const { RESERVED_PLATFORM_LABELS } = require("../../shared/utils/platformSubdomain");

const MAX_SLUG_LEN = 50;
const FALLBACK_BASE = "my-portfolio";
/** Longest uniqueness suffix: "-" + 6 hex chars from randomSlugSuffix(). */
const WORST_CASE_UNIQUE_SUFFIX = `-${"f".repeat(6)}`;

function normalizeSlugSource(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isReservedSlugCandidate(slug) {
  const normalized = String(slug || "").trim().toLowerCase();
  return RESERVED_PLATFORM_LABELS.has(normalized);
}

function tryAssertPublicSlug(slug) {
  if (!slug || isReservedSlugCandidate(slug)) {
    return null;
  }
  try {
    return assertPublicSlug(slug);
  } catch (_err) {
    return null;
  }
}

function trimBaseForSuffix(base, suffix) {
  const maxBase = MAX_SLUG_LEN - suffix.length;
  if (maxBase < 1) return "";
  if (base.length <= maxBase) return base;
  let trimmed = base;
  while (trimmed.length > maxBase) {
    const next = trimmed.replace(/-?[^-]+$/, "").replace(/-+$/, "");
    if (!next || next === trimmed) {
      return trimmed.slice(0, maxBase).replace(/-+$/, "");
    }
    trimmed = next;
  }
  return trimmed;
}

function ensureValidBaseSlug(rawBase) {
  const normalized = normalizeSlugSource(rawBase);
  const baseWithSuffixRoom = trimBaseForSuffix(normalized, WORST_CASE_UNIQUE_SUFFIX);
  const candidates = [
    baseWithSuffixRoom,
    ...["-site", "-portfolio"].map((suffix) => {
      const base = trimBaseForSuffix(normalized, suffix);
      return base ? `${base}${suffix}` : "";
    }),
    FALLBACK_BASE,
  ].filter(Boolean);

  for (const candidate of candidates) {
    const valid = tryAssertPublicSlug(candidate);
    if (valid) return valid;
  }
  return FALLBACK_BASE;
}

function buildBaseSlugFromMetadata({ title, businessName }) {
  const titleTrim = typeof title === "string" ? title.trim() : "";
  const businessTrim = typeof businessName === "string" ? businessName.trim() : "";
  if (titleTrim) return ensureValidBaseSlug(titleTrim);
  if (businessTrim) return ensureValidBaseSlug(businessTrim);
  return FALLBACK_BASE;
}

async function slugIsTaken(slug) {
  const normalized = String(slug || "").trim().toLowerCase();
  if (!normalized) return false;
  const [published, draft] = await Promise.all([
    Portfolio.findOne({ slug: normalized }).select("_id").lean(),
    PortfolioDraft.findOne({ slug: normalized }).select("_id").lean(),
  ]);
  return Boolean(published || draft);
}

function randomSlugSuffix() {
  return crypto.randomBytes(3).toString("hex");
}

async function buildDefaultSlugCandidates({ title, businessName }) {
  const base = buildBaseSlugFromMetadata({ title, businessName });
  const ordered = [];
  const pushUnique = (slug) => {
    if (!slug || ordered.includes(slug)) return;
    ordered.push(slug);
  };

  pushUnique(base);
  for (let i = 2; i <= 10; i += 1) {
    const suffix = `-${i}`;
    const trimmed = trimBaseForSuffix(base, suffix);
    const candidate = trimmed ? `${trimmed}${suffix}` : `${base}${suffix}`.slice(0, MAX_SLUG_LEN);
    const valid = tryAssertPublicSlug(candidate);
    if (valid) pushUnique(valid);
  }
  for (let n = 0; n < 3; n += 1) {
    const suffix = `-${randomSlugSuffix()}`;
    const trimmed = trimBaseForSuffix(base, suffix);
    const candidate = trimmed ? `${trimmed}${suffix}` : `${base}${suffix}`.slice(0, MAX_SLUG_LEN);
    const valid = tryAssertPublicSlug(candidate);
    if (valid) pushUnique(valid);
  }

  const available = [];
  for (const slug of ordered) {
    if (!(await slugIsTaken(slug))) {
      available.push(slug);
    }
  }
  return available.length > 0 ? available : ordered;
}

module.exports = {
  FALLBACK_BASE,
  buildBaseSlugFromMetadata,
  buildDefaultSlugCandidates,
  normalizeSlugSource,
  slugIsTaken,
  tryAssertPublicSlug,
};