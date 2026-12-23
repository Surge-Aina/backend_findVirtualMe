const { isSafeSameSitePath } = require("../site-export/sanitizeUrl");

class SectionUrlValidationError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "PortfolioValidationError";
    this.status = 400;
    this.code = "INVALID_SECTION_DATA";
    this.details = details;
  }
}

const EXPLICIT_URL_KEYS = new Set([
  "link",
  "url",
  "href",
  "website",
  "primarybuttonurl",
  "secondarybuttonurl",
  "ctaurl",
  "resumeurl",
  "githuburl",
  "liveurl",
  "logourl",
  "videourl",
  "embedurl",
  "canonicalurl",
  "ogimage",
]);

const IMAGE_DATA_URL_KEYS = new Set([
  "imageurl",
  "logourl",
  "profileimage",
  "avatarurl",
  "ogimage",
  "src",
  "backgroundimage",
  "logoimage",
  "initialsbgimageurl",
]);

const FORBIDDEN_SCHEME = /^(javascript:|vbscript:)/i;
const DISALLOWED_URL_SCHEME = /^(javascript:|vbscript:|file:|blob:)/i;
const ENCODED_CRLF = /%(?:0d|0a)/i;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/;
const FRAGMENT_CHARS = /^[a-zA-Z0-9_.~%-]*$/;
const SAFE_RASTER_DATA_IMAGE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp|ico);base64,[a-z0-9+/]+=*$/i;

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function fieldKeyLeaf(fieldKey) {
  const last = String(fieldKey).split(".").pop() || String(fieldKey);
  return last.replace(/\[\d+\]/g, "");
}

function isUrlFieldKey(key) {
  if (typeof key !== "string") return false;
  const lower = key.toLowerCase();
  if (EXPLICIT_URL_KEYS.has(lower)) return true;
  if (IMAGE_DATA_URL_KEYS.has(lower) || lower === "image") return true;
  return /url$/i.test(key) || /href$/i.test(key);
}

function isImageDataUrlField(fieldKey) {
  const leaf = fieldKeyLeaf(fieldKey).toLowerCase();
  return IMAGE_DATA_URL_KEYS.has(leaf) || leaf === "image";
}

function rejectInvalid(field, blockType) {
  throw new SectionUrlValidationError(`Invalid URL in ${field}`, {
    code: "INVALID_SECTION_DATA",
    details: { blockType, field },
  });
}

function validateUrlString(value, fieldKey, blockType) {
  if (typeof value !== "string") return;
  const trimmed = value.trim();
  if (!trimmed) return;

  if (CONTROL_CHARS.test(trimmed) || ENCODED_CRLF.test(trimmed)) {
    rejectInvalid(fieldKey, blockType);
  }

  const lower = trimmed.toLowerCase();
  if (DISALLOWED_URL_SCHEME.test(lower) || FORBIDDEN_SCHEME.test(lower) || trimmed.startsWith("//")) {
    rejectInvalid(fieldKey, blockType);
  }

  if (lower.startsWith("data:")) {
    if (isImageDataUrlField(fieldKey) && SAFE_RASTER_DATA_IMAGE.test(trimmed)) {
      return;
    }
    rejectInvalid(fieldKey, blockType);
  }

  if (trimmed.startsWith("#")) {
    const fragment = trimmed.slice(1);
    if (fragment.length > 512 || (fragment && !FRAGMENT_CHARS.test(fragment))) {
      rejectInvalid(fieldKey, blockType);
    }
    return;
  }

  if (trimmed.startsWith("/")) {
    if (!isSafeSameSitePath(trimmed)) {
      rejectInvalid(fieldKey, blockType);
    }
    return;
  }

  if (/^mailto:/i.test(trimmed) || /^tel:/i.test(trimmed)) {
    return;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        rejectInvalid(fieldKey, blockType);
      }
    } catch {
      rejectInvalid(fieldKey, blockType);
    }
    return;
  }

  if (FORBIDDEN_SCHEME.test(lower.replace(/\s+/g, ""))) {
    rejectInvalid(fieldKey, blockType);
  }
}

function assertDashboardSectionUrls(value, blockType, fieldPath = "") {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertDashboardSectionUrls(value[i], blockType, fieldPath ? `${fieldPath}[${i}]` : `[${i}]`);
    }
    return;
  }
  if (!isPlainObject(value)) return;

  for (const [key, val] of Object.entries(value)) {
    const path = fieldPath ? `${fieldPath}.${key}` : key;
    if (isUrlFieldKey(key)) {
      validateUrlString(val, path, blockType);
    }
    assertDashboardSectionUrls(val, blockType, path);
  }
}

module.exports = {
  isUrlFieldKey,
  assertDashboardSectionUrls,
  SectionUrlValidationError,
};