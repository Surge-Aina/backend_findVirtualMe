const { isSafeSameSitePath } = require("../site-export/sanitizeUrl");

class SectionDataValidationError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "PortfolioValidationError";
    this.status = 400;
    this.code = "INVALID_SECTION_DATA";
    this.details = details;
  }
}

const MEDIA_SECTION_EDIT_TYPES = new Set(["blog", "gallery"]);

const MAX_SHORT_STRING = 512;
const MAX_CONTENT_STRING = 4000;
const MAX_ITEM_ARRAY = 50;

const BLOG_PATCH_KEYS = new Set(["sectionTitle", "readMoreText", "posts"]);
const BLOG_POST_KEYS = new Set([
  "id",
  "slug",
  "title",
  "excerpt",
  "content",
  "category",
  "publishDate",
  "readTime",
  "image",
  "url",
]);

const GALLERY_PATCH_KEYS = new Set([
  "sectionTitle",
  "sectionSubtitle",
  "allLabel",
  "items",
  "facilityImages",
  "beforeAfterCases",
]);
const GALLERY_ITEM_KEYS = new Set([
  "title",
  "subtitle",
  "category",
  "imageUrl",
  "beforeImageUrl",
  "afterImageUrl",
]);
const GALLERY_FACILITY_KEYS = new Set(["url", "caption"]);
const GALLERY_CASE_KEYS = new Set(["title", "treatment", "duration", "description", "beforeImage", "afterImage"]);

const BLOG_MEDIA_URL_KEYS = new Set(["image", "url"]);
const GALLERY_MEDIA_URL_KEYS = new Set([
  "imageUrl",
  "beforeImageUrl",
  "afterImageUrl",
  "url",
  "beforeImage",
  "afterImage",
]);

function isForbiddenKey(key) {
  return (
    key === "__proto__" ||
    key === "constructor" ||
    key === "prototype" ||
    (typeof key === "string" && key.startsWith("$"))
  );
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function rejectPatch(message, details) {
  throw new SectionDataValidationError(message, details);
}

function assertStrictString(value, field, maxLen) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") {
    rejectPatch(`${field} must be a string`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) {
    rejectPatch(`${field} exceeds maximum length`, { field });
  }
  return trimmed;
}

function assertHttpOrSameSitePath(value, field) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") {
    rejectPatch(`Invalid URL in ${field}`, { field });
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("data:") || lower.startsWith("vbscript:")) {
    rejectPatch(`Invalid URL in ${field}`, { field });
  }
  if (trimmed.startsWith("/")) {
    if (!isSafeSameSitePath(trimmed)) {
      rejectPatch(`Invalid URL in ${field}`, { field });
    }
    return trimmed;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    rejectPatch(`Invalid URL in ${field}`, { field });
  }
  if (trimmed.length > MAX_SHORT_STRING) {
    rejectPatch(`Invalid URL in ${field}`, { field, reason: "url_too_long" });
  }
  try {
    const protocol = new URL(trimmed).protocol;
    if (protocol !== "http:" && protocol !== "https:") {
      rejectPatch(`Invalid URL in ${field}`, { field });
    }
  } catch (_err) {
    rejectPatch(`Invalid URL in ${field}`, { field });
  }
  return trimmed;
}

function assertPatchKeys(fields, allowed, blockType) {
  if (!isPlainObject(fields)) {
    rejectPatch("fields must be an object", { field: "fields", blockType });
  }
  for (const key of Object.keys(fields)) {
    if (isForbiddenKey(key) || !allowed.has(key)) {
      rejectPatch("Unknown field", { field: key, blockType });
    }
  }
}

function assertObjectKeys(raw, allowed, fieldPrefix, blockType) {
  if (!isPlainObject(raw)) {
    rejectPatch(`${fieldPrefix} must be an object`, { field: fieldPrefix, blockType });
  }
  for (const key of Object.keys(raw)) {
    if (isForbiddenKey(key) || !allowed.has(key)) {
      rejectPatch("Unknown field", { field: `${fieldPrefix}.${key}`, blockType });
    }
  }
}

function validateBlogPost(raw, index, blockType) {
  assertObjectKeys(raw, BLOG_POST_KEYS, `posts[${index}]`, blockType);
  const out = {};
  for (const key of BLOG_POST_KEYS) {
    if (raw[key] === undefined) continue;
    if (BLOG_MEDIA_URL_KEYS.has(key)) {
      out[key] = assertHttpOrSameSitePath(raw[key], `posts[${index}].${key}`);
    } else if (key === "content") {
      out[key] = assertStrictString(raw[key], `posts[${index}].content`, MAX_CONTENT_STRING);
    } else {
      out[key] = assertStrictString(raw[key], `posts[${index}].${key}`, MAX_SHORT_STRING);
    }
  }
  return out;
}

function validateGalleryItem(raw, index, blockType) {
  assertObjectKeys(raw, GALLERY_ITEM_KEYS, `items[${index}]`, blockType);
  const out = {};
  for (const key of GALLERY_ITEM_KEYS) {
    if (raw[key] === undefined) continue;
    if (GALLERY_MEDIA_URL_KEYS.has(key)) {
      out[key] = assertHttpOrSameSitePath(raw[key], `items[${index}].${key}`);
    } else {
      out[key] = assertStrictString(raw[key], `items[${index}].${key}`, MAX_SHORT_STRING);
    }
  }
  return out;
}

function validateFacilityImage(raw, index, blockType) {
  assertObjectKeys(raw, GALLERY_FACILITY_KEYS, `facilityImages[${index}]`, blockType);
  return {
    url: assertHttpOrSameSitePath(raw.url, `facilityImages[${index}].url`),
    caption: assertStrictString(raw.caption, `facilityImages[${index}].caption`, MAX_SHORT_STRING),
  };
}

function validateBeforeAfterCase(raw, index, blockType) {
  assertObjectKeys(raw, GALLERY_CASE_KEYS, `beforeAfterCases[${index}]`, blockType);
  const out = {};
  for (const key of GALLERY_CASE_KEYS) {
    if (raw[key] === undefined) continue;
    if (key === "beforeImage" || key === "afterImage") {
      out[key] = assertHttpOrSameSitePath(raw[key], `beforeAfterCases[${index}].${key}`);
    } else if (key === "description") {
      out[key] = assertStrictString(raw[key], `beforeAfterCases[${index}].description`, MAX_SHORT_STRING);
    } else {
      out[key] = assertStrictString(raw[key], `beforeAfterCases[${index}].${key}`, MAX_SHORT_STRING);
    }
  }
  return out;
}

function validateBlogPatch(fields) {
  const blockType = "blog";
  assertPatchKeys(fields, BLOG_PATCH_KEYS, blockType);
  const out = {};
  if (fields.sectionTitle !== undefined) {
    out.sectionTitle = assertStrictString(fields.sectionTitle, "sectionTitle", MAX_SHORT_STRING);
  }
  if (fields.readMoreText !== undefined) {
    out.readMoreText = assertStrictString(fields.readMoreText, "readMoreText", MAX_SHORT_STRING);
  }
  if (fields.posts !== undefined) {
    if (!Array.isArray(fields.posts)) {
      rejectPatch("posts must be an array", { field: "posts", blockType });
    }
    if (fields.posts.length > MAX_ITEM_ARRAY) {
      rejectPatch("posts exceeds maximum length", { field: "posts", blockType });
    }
    out.posts = fields.posts.map((row, index) => validateBlogPost(row, index, blockType));
  }
  return out;
}

function validateGalleryPatch(fields) {
  const blockType = "gallery";
  assertPatchKeys(fields, GALLERY_PATCH_KEYS, blockType);
  const out = {};
  for (const key of ["sectionTitle", "sectionSubtitle", "allLabel"]) {
    if (fields[key] !== undefined) {
      out[key] = assertStrictString(fields[key], key, MAX_SHORT_STRING);
    }
  }
  if (fields.items !== undefined) {
    if (!Array.isArray(fields.items)) {
      rejectPatch("items must be an array", { field: "items", blockType });
    }
    if (fields.items.length > MAX_ITEM_ARRAY) {
      rejectPatch("items exceeds maximum length", { field: "items", blockType });
    }
    out.items = fields.items.map((row, index) => validateGalleryItem(row, index, blockType));
  }
  if (fields.facilityImages !== undefined) {
    if (!Array.isArray(fields.facilityImages)) {
      rejectPatch("facilityImages must be an array", { field: "facilityImages", blockType });
    }
    if (fields.facilityImages.length > MAX_ITEM_ARRAY) {
      rejectPatch("facilityImages exceeds maximum length", { field: "facilityImages", blockType });
    }
    out.facilityImages = fields.facilityImages.map((row, index) =>
      validateFacilityImage(row, index, blockType)
    );
  }
  if (fields.beforeAfterCases !== undefined) {
    if (!Array.isArray(fields.beforeAfterCases)) {
      rejectPatch("beforeAfterCases must be an array", { field: "beforeAfterCases", blockType });
    }
    if (fields.beforeAfterCases.length > MAX_ITEM_ARRAY) {
      rejectPatch("beforeAfterCases exceeds maximum length", {
        field: "beforeAfterCases",
        blockType,
      });
    }
    out.beforeAfterCases = fields.beforeAfterCases.map((row, index) =>
      validateBeforeAfterCase(row, index, blockType)
    );
  }
  return out;
}

function validateMediaSectionPatch(sectionType, fields) {
  if (!MEDIA_SECTION_EDIT_TYPES.has(sectionType)) {
    rejectPatch("Unsupported section type", { field: "sectionId" });
  }
  if (sectionType === "blog") return validateBlogPatch(fields);
  return validateGalleryPatch(fields);
}

module.exports = {
  MEDIA_SECTION_EDIT_TYPES,
  SectionDataValidationError,
  validateMediaSectionPatch,
  MAX_SHORT_STRING,
  MAX_CONTENT_STRING,
  MAX_ITEM_ARRAY,
  isForbiddenKey,
  isPlainObject,
  rejectPatch,
  assertStrictString,
  assertHttpOrSameSitePath,
  assertPatchKeys,
  assertObjectKeys,
};