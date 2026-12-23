const { normalizePuckType, PUCK_COMPONENTS, assertComponentTypeEnabled } = require("./componentRegistry");
const { assertValidIanaTimezone } = require("../../../shared/validation/ianaTimezone");
const { propsToSectionData } = require("./puckDataMapping");
const { isComponentVideoEnabled } = require("../../../shared/config/featureComponentVideo");
const { isComponentTeamEnabled } = require("../../../shared/config/featureComponentTeam");
const { isComponentStatsEnabled } = require("../../../shared/config/featureComponentStats");
const { isComponentProjectsEnabled } = require("../../../shared/config/featureComponentProjects");
const { isComponentCertificationsEnabled } = require("../../../shared/config/featureComponentCertifications");
const { isComponentClientLogosEnabled } = require("../../../shared/config/featureComponentClientLogos");
const { isFeatureComponentCaseStudyEnabled } = require("../../../shared/config/featureComponentCaseStudy");

const MAX_CONFIG_BYTES = 50 * 1024;

class ComponentConfigError extends Error {
  constructor(message, { status = 400, code = "invalid_component_config", details } = {}) {
    super(message);
    this.name = "ComponentConfigError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function configSizeBytes(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value ?? {}), "utf8");
  } catch (_err) {
    return Infinity;
  }
}

function getConfigJsonSchema(typeOrLegacyId) {
  const type = normalizePuckType(typeOrLegacyId);
  if (!type) return null;
  const entry = PUCK_COMPONENTS[type];
  if (!entry) return null;
  return {
    type: "object",
    description: "Puck props object (ComponentData.props); id is optional on create.",
    properties: Object.fromEntries(
      Object.keys({ ...entry.defaultProps, id: "" }).map((key) => [key, { type: "unknown" }])
    ),
    puckFields: entry.fields,
    defaultProps: entry.defaultProps,
  };
}

function assertAllowedKey(key, path) {
  if (key === "id") return;
  if (key === "__proto__" || key === "constructor") {
    throw new ComponentConfigError(`Invalid prop at ${path}`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
}

const PATH_SEGMENT = /^[a-zA-Z0-9_.~%-]*$/;
const PATH_QUERY = /^[a-zA-Z0-9&=%_.~+-]*$/;
const ENCODED_SLASH_OR_BACKSLASH = /%(?:2f|5c)/i;
const ENCODED_PATH_TRAVERSAL_MARKERS = [
  /%2e%2e/i,
  /%252e%252e/i,
  /\.\.%2f/i,
  /\.\.%5c/i,
  /%2e%2e%2f/i,
  /%2e%2e%5c/i,
];

function assertEncodedPathTraversalMarkers(raw, path) {
  const lower = String(raw).toLowerCase();
  for (const marker of ENCODED_PATH_TRAVERSAL_MARKERS) {
    if (marker.test(lower)) {
      throw new ComponentConfigError(`${path} must not contain encoded path traversal`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
  }
}

function decodeUrlPathSegment(segment) {
  try {
    return decodeURIComponent(segment.replace(/\+/g, " "));
  } catch (_err) {
    return segment;
  }
}

function decodeUrlPathSegmentDeep(segment) {
  let decoded = String(segment);
  for (let i = 0; i < 4; i += 1) {
    const next = decodeUrlPathSegment(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

function assertNoEncodedTraversalInSameSitePath(pathPart, path) {
  assertEncodedPathTraversalMarkers(pathPart, path);
  const lower = String(pathPart).toLowerCase();
  if (ENCODED_SLASH_OR_BACKSLASH.test(lower)) {
    throw new ComponentConfigError(`${path} must not contain encoded path traversal`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
}

function assertNoEncodedTraversalInUrl(raw, parsed, path) {
  assertEncodedPathTraversalMarkers(raw, path);
  const lower = String(raw).toLowerCase();
  if (ENCODED_SLASH_OR_BACKSLASH.test(lower)) {
    throw new ComponentConfigError(`${path} must not contain encoded path traversal`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  const segments = String(parsed.pathname || "")
    .split("/")
    .filter(Boolean);
  for (const segment of segments) {
    const decoded = decodeUrlPathSegment(segment);
    if (decoded === ".." || decoded === ".") {
      throw new ComponentConfigError(`${path} must not contain path traversal`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
  }
}

function validateHttpUrlWithHost(value, path) {
  const trimmed = String(value).trim();
  if (!trimmed) {
    throw new ComponentConfigError(`${path} must be a non-empty http(s) URL`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  const withoutScheme = trimmed.replace(/^https?:\/\//i, "");
  if (withoutScheme.startsWith("/")) {
    throw new ComponentConfigError(`${path} must include a host`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_err) {
    throw new ComponentConfigError(`${path} must be a valid http(s) URL`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ComponentConfigError(`${path} must use http or https`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  if (!parsed.hostname) {
    throw new ComponentConfigError(`${path} must include a host`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  assertNoEncodedTraversalInUrl(trimmed, parsed, path);
  return trimmed;
}

function validateHttpUrlString(value, path) {
  validateHttpUrlWithHost(value, path);
}

function validateSameSitePath(value, path) {
  if (value.length > 512) {
    throw new ComponentConfigError(`${path} must be a valid same-site path`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  if (!value.startsWith("/") || value.startsWith("//")) {
    throw new ComponentConfigError(`${path} must be a valid same-site path`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  if (value.length < 2 || value[1] === "/") {
    throw new ComponentConfigError(`${path} must be a valid same-site path`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }

  const qIdx = value.indexOf("?");
  const pathPart = qIdx >= 0 ? value.slice(0, qIdx) : value;
  const query = qIdx >= 0 ? value.slice(qIdx + 1) : null;

  assertNoEncodedTraversalInSameSitePath(pathPart, path);
  const segments = pathPart.split("/").slice(1);
  for (const seg of segments) {
    if (seg === ".." || seg === ".") {
      throw new ComponentConfigError(`${path} must not contain '.' or '..' segments`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
    const decoded = decodeUrlPathSegmentDeep(seg);
    if (decoded === ".." || decoded === ".") {
      throw new ComponentConfigError(`${path} must not contain path traversal`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
    if (!PATH_SEGMENT.test(seg)) {
      throw new ComponentConfigError(`${path} must be a valid same-site path`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
  }

  if (query !== null) {
    if (query.length > 512) {
      throw new ComponentConfigError(`${path} query exceeds maximum length`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
    if (!PATH_QUERY.test(query)) {
      throw new ComponentConfigError(`${path} has an invalid query string`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
  }
}

const ALLOWED_VIDEO_EMBED_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
  "vimeo.com",
  "www.vimeo.com",
  "player.vimeo.com",
  "loom.com",
  "www.loom.com",
]);

const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]+$/;
const VIMEO_VIDEO_ID = /^[0-9]+$/;
const LOOM_VIDEO_ID = /^[A-Za-z0-9]+$/;

function invalidVideoConfig(path, message) {
  throw new ComponentConfigError(message, {
    code: "invalid_component_config",
    details: { field: path },
  });
}

function normalizeVideoEmbedUrl(value, path = "embedUrl") {
  const trimmed = String(value).trim();
  if (!trimmed) return "";
  if (/^\s*(javascript|data|vbscript):/i.test(trimmed)) {
    invalidVideoConfig(path, `${path} must use https from an allowed video host`);
  }
  let parsed;
  try {
    parsed = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  } catch {
    invalidVideoConfig(path, `${path} must be a valid https URL`);
  }
  if (parsed.protocol !== "https:") {
    invalidVideoConfig(path, `${path} must use https`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_VIDEO_EMBED_HOSTS.has(host)) {
    invalidVideoConfig(path, `${path} host is not allowed`);
  }

  if (host === "youtu.be") {
    const id = parsed.pathname.replace(/^\//, "").split("/")[0];
    if (!id || !YOUTUBE_VIDEO_ID.test(id)) {
      invalidVideoConfig(path, `${path} has an invalid YouTube id`);
    }
    return `https://www.youtube-nocookie.com/embed/${id}`;
  }

  if (
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    const parts = parsed.pathname.split("/").filter(Boolean);
    let id = null;
    if (parts[0] === "embed" && parts[1]) id = parts[1];
    else if (parts[0] === "shorts" && parts[1]) id = parts[1];
    else id = parsed.searchParams.get("v");
    if (!id || !YOUTUBE_VIDEO_ID.test(id)) {
      invalidVideoConfig(path, `${path} has an invalid YouTube id`);
    }
    return `https://www.youtube-nocookie.com/embed/${id}`;
  }

  if (host === "vimeo.com" || host === "www.vimeo.com" || host === "player.vimeo.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    let id = parts[parts.length - 1];
    if (parts[0] === "video" && parts[1]) id = parts[1];
    if (!id || !VIMEO_VIDEO_ID.test(id)) {
      invalidVideoConfig(path, `${path} has an invalid Vimeo id`);
    }
    return `https://player.vimeo.com/video/${id}`;
  }

  if (host === "loom.com" || host === "www.loom.com") {
    const parts = parsed.pathname.split("/").filter(Boolean);
    const id = parts[parts.length - 1];
    if (!id || !LOOM_VIDEO_ID.test(id)) {
      invalidVideoConfig(path, `${path} has an invalid Loom id`);
    }
    return `https://www.loom.com/embed/${id}`;
  }

  invalidVideoConfig(path, `${path} host is not allowed`);
}

function normalizeQrCodeTarget(value, path = "target") {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") {
    throw new ComponentConfigError(`${path} must be a string`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("/")) {
    validateSameSitePath(trimmed, path);
    return trimmed;
  }
  return validateHttpUrlWithHost(trimmed, path);
}

function validateObjectIdProp(value, path, { required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) {
      throw new ComponentConfigError(`${path} is required`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
    return;
  }
  if (typeof value !== "string" || !/^[a-fA-F0-9]{24}$/.test(value)) {
    throw new ComponentConfigError(`${path} must be a valid id`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
}

function validateTextValue(value, field, path, { required = false, httpUrl = false } = {}) {
  if (value === undefined || value === null) {
    if (required) {
      throw new ComponentConfigError(`${path} is required`, {
        code: "invalid_component_config",
        details: { field: path },
      });
    }
    return;
  }
  if (typeof value !== "string") {
    throw new ComponentConfigError(`${path} must be a string`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  const max = field.maxLength ?? 4000;
  if (value.length > max) {
    throw new ComponentConfigError(`${path} exceeds maximum length`, {
      code: "invalid_component_config",
      details: { field: path, max },
    });
  }
  if (httpUrl) {
    validateHttpUrlWithHost(value, path);
  }
}

function validateNumberValue(value, field, path) {
  if (value === undefined || value === null) return;
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new ComponentConfigError(`${path} must be a number`, {
      code: "invalid_component_config",
      details: { field: path },
    });
  }
  if (field.min !== undefined && num < field.min) {
    throw new ComponentConfigError(`${path} must be >= ${field.min}`, {
      code: "invalid_component_config",
      details: { field: path, min: field.min },
    });
  }
  if (field.max !== undefined && num > field.max) {
    throw new ComponentConfigError(`${path} must be <= ${field.max}`, {
      code: "invalid_component_config",
      details: { field: path, max: field.max },
    });
  }
}

function validateRadioValue(value, field, path) {
  if (value === undefined || value === null) return;
  const options = field.options || [];
  const allowed = options.map((o) => o.value);
  if (!allowed.some((v) => v === value)) {
    throw new ComponentConfigError(`${path} has an invalid value`, {
      code: "invalid_component_config",
      details: { field: path, allowed },
    });
  }
}

function stripFieldValue(field, value) {
  if (value === undefined || value === null) return value;
  switch (field.type) {
    case "object": {
      const out = {};
      const objectFields = field.objectFields || {};
      for (const key of Object.keys(objectFields)) {
        if (value[key] !== undefined) {
          out[key] = stripFieldValue(objectFields[key], value[key]);
        }
      }
      return out;
    }
    case "array":
      return (Array.isArray(value) ? value : []).map((item) =>
        stripFieldValue({ type: "object", objectFields: field.arrayFields || {} }, item)
      );
    default:
      return value;
  }
}

function stripPropsAgainstFields(fields, value) {
  if (!fields || value === undefined || value === null) return {};
  const out = {};
  for (const [key, field] of Object.entries(fields)) {
    if (value[key] === undefined) continue;
    out[key] = stripFieldValue(field, value[key]);
  }
  return out;
}

function validateFieldValue(field, value, path, { required = false, relaxItemUrlHttp = false } = {}) {
  switch (field.type) {
    case "text":
    case "textarea": {
      const nestedItemUrl = /\[\d+\]\.url$/.test(path);
      const httpUrl = path.endsWith(".url") && !(relaxItemUrlHttp && nestedItemUrl);
      validateTextValue(value, field, path, { required, httpUrl });
      break;
    }
    case "number":
      validateNumberValue(value, field, path);
      break;
    case "radio":
      validateRadioValue(value, field, path);
      break;
    case "object":
      if (value === undefined || value === null) return;
      if (typeof value !== "object" || Array.isArray(value)) {
        throw new ComponentConfigError(`${path} must be an object`, {
          code: "invalid_component_config",
          details: { field: path },
        });
      }
      for (const key of Object.keys(value)) {
        assertAllowedKey(key, `${path}.${key}`);
        const sub = field.objectFields?.[key];
        if (sub) {
          validateFieldValue(sub, value[key], `${path}.${key}`);
        } else {
          throw new ComponentConfigError(`Unknown nested prop "${key}"`, {
            code: "invalid_component_config",
            details: { field: `${path}.${key}` },
          });
        }
      }
      break;
    case "array":
      if (value === undefined || value === null) return;
      if (!Array.isArray(value)) {
        throw new ComponentConfigError(`${path} must be an array`, {
          code: "invalid_component_config",
          details: { field: path },
        });
      }
      if (field.min !== undefined && value.length < field.min) {
        throw new ComponentConfigError(`${path} requires at least ${field.min} items`, {
          code: "invalid_component_config",
          details: { field: path, min: field.min },
        });
      }
      if (field.max !== undefined && value.length > field.max) {
        throw new ComponentConfigError(`${path} exceeds ${field.max} items`, {
          code: "invalid_component_config",
          details: { field: path, max: field.max },
        });
      }
      value.forEach((item, index) => {
        const itemPath = `${path}[${index}]`;
        if (typeof item !== "object" || !item || Array.isArray(item)) {
          throw new ComponentConfigError(`${itemPath} must be an object`, {
            code: "invalid_component_config",
            details: { field: itemPath },
          });
        }
        const arrayFields = field.arrayFields || {};
        for (const key of Object.keys(item)) {
          assertAllowedKey(key, `${itemPath}.${key}`);
          const sub = arrayFields[key];
          if (sub) {
            validateFieldValue(sub, item[key], `${itemPath}.${key}`, {
              required: sub.type === "text" && key === "url",
              relaxItemUrlHttp,
            });
          } else {
            throw new ComponentConfigError(`Unknown nested prop "${key}"`, {
              code: "invalid_component_config",
              details: { field: `${itemPath}.${key}` },
            });
          }
        }
        if (arrayFields.url && item.url !== undefined && !relaxItemUrlHttp) {
          validateTextValue(
            item.url,
            { ...arrayFields.url, maxLength: 2048 },
            `${itemPath}.url`,
            { required: true, httpUrl: true }
          );
        }
        if (arrayFields.title && item.title !== undefined) {
          validateTextValue(item.title, arrayFields.title, `${itemPath}.title`, { required: true });
        }
        if (arrayFields.quote && item.quote !== undefined) {
          validateTextValue(item.quote, arrayFields.quote, `${itemPath}.quote`, { required: true });
        }
        if (arrayFields.day && item.day !== undefined) {
          validateTextValue(item.day, arrayFields.day, `${itemPath}.day`, { required: true });
        }
        if (arrayFields.rating !== undefined && item.rating !== undefined) {
          validateNumberValue(item.rating, arrayFields.rating, `${itemPath}.rating`);
        }
      });
      break;
    default:
      break;
  }
}

function mergeWithDefaultProps(defaultProps, props) {
  const base = JSON.parse(JSON.stringify(defaultProps || {}));
  if (!props || typeof props !== "object") return base;
  return { ...base, ...props };
}

function validateComponentProps(typeOrLegacyId, props) {
  assertComponentTypeEnabled(typeOrLegacyId);
  const type = normalizePuckType(typeOrLegacyId);
  if (!type) {
    throw new ComponentConfigError("Unknown component type", {
      code: "unknown_component",
      details: { type: typeOrLegacyId },
    });
  }

  const entry = PUCK_COMPONENTS[type];
  const merged = mergeWithDefaultProps(entry.defaultProps, props);

  if (props?.id !== undefined && props.id !== null && typeof props.id !== "string") {
    throw new ComponentConfigError("props.id must be a string when provided", {
      code: "invalid_component_config",
      details: { field: "id" },
    });
  }

  for (const key of Object.keys(props || {})) {
    assertAllowedKey(key, key);
    if (!entry.fields[key] && key !== "id") {
      throw new ComponentConfigError(`Unknown prop "${key}"`, {
        code: "invalid_component_config",
        details: { field: key, type },
      });
    }
  }

  const relaxItemUrlHttp =
    (type === "Certifications" && isComponentCertificationsEnabled()) ||
    (type === "ClientLogos" && isComponentClientLogosEnabled());

  for (const [key, field] of Object.entries(entry.fields)) {
    validateFieldValue(field, merged[key], key, { relaxItemUrlHttp });
  }

  if (type === "QrCode") {
    if (merged.target !== undefined && merged.target !== null && merged.target !== "") {
      merged.target = normalizeQrCodeTarget(merged.target, "target");
    } else {
      merged.target = "";
    }
  }
  if (type === "VoucherOffer") {
    validateObjectIdProp(merged.voucherId, "voucherId", { required: true });
    if (merged.ctaUrl) {
      merged.ctaUrl = validateHttpUrlWithHost(merged.ctaUrl, "ctaUrl");
      validateTextValue(merged.ctaUrl, { maxLength: 2048 }, "ctaUrl", { httpUrl: true });
    }
  }
  if (type === "Projects" && isComponentProjectsEnabled()) {
    if (Array.isArray(merged.items)) {
      merged.items = merged.items.map((item, index) => {
        const out = { ...item };
        const urlFields = ["githubUrl", "liveUrl", "link"];
        for (const key of urlFields) {
          const raw = props?.items?.[index]?.[key] ?? out[key];
          if (typeof raw === "string" && /^\s*(javascript|data|vbscript):/i.test(raw.trim())) {
            throw new ComponentConfigError(`${key} must use http(s) or a same-site path`, {
              code: "invalid_component_config",
              details: { field: `items[${index}].${key}` },
            });
          }
          if (out[key] !== undefined && out[key] !== null && out[key] !== "") {
            out[key] = normalizeQrCodeTarget(out[key], `items[${index}].${key}`);
          } else if (out[key] === "") {
            out[key] = "";
          }
        }
        return out;
      });
    }
  }
  if (type === "Certifications" && isComponentCertificationsEnabled()) {
    if (Array.isArray(merged.items)) {
      merged.items = merged.items.map((item, index) => {
        const out = { ...item };
        const raw = props?.items?.[index]?.url ?? out.url;
        if (typeof raw === "string" && /^\s*(javascript|data|vbscript):/i.test(raw.trim())) {
          throw new ComponentConfigError("url must use http(s) or a same-site path", {
            code: "invalid_component_config",
            details: { field: `items[${index}].url` },
          });
        }
        if (typeof raw === "string" && raw.trim().startsWith("//")) {
          throw new ComponentConfigError("url must use http(s) or a same-site path", {
            code: "invalid_component_config",
            details: { field: `items[${index}].url` },
          });
        }
        if (out.url !== undefined && out.url !== null && out.url !== "") {
          out.url = normalizeQrCodeTarget(out.url, `items[${index}].url`);
        } else if (out.url === "") {
          out.url = "";
        }
        return out;
      });
    }
  }
  if (type === "CaseStudy" && isFeatureComponentCaseStudyEnabled()) {
    const rawLink = props?.link ?? merged.link;
    if (typeof rawLink === "string" && /^\s*(javascript|data|vbscript):/i.test(rawLink.trim())) {
      throw new ComponentConfigError("link must use http(s) or a same-site path", {
        code: "invalid_component_config",
        details: { field: "link" },
      });
    }
    if (typeof rawLink === "string" && rawLink.trim().startsWith("//")) {
      throw new ComponentConfigError("link must use http(s) or a same-site path", {
        code: "invalid_component_config",
        details: { field: "link" },
      });
    }
    if (merged.link !== undefined && merged.link !== null && merged.link !== "") {
      merged.link = normalizeQrCodeTarget(merged.link, "link");
    } else if (merged.link === "") {
      merged.link = "";
    }
  }
  if (type === "ClientLogos" && isComponentClientLogosEnabled()) {
    if (Array.isArray(merged.items)) {
      merged.items = merged.items.map((item, index) => {
        const out = { ...item };
        const urlFields = ["logoUrl", "url"];
        for (const key of urlFields) {
          const raw = props?.items?.[index]?.[key] ?? out[key];
          if (typeof raw === "string" && /^\s*(javascript|data|vbscript):/i.test(raw.trim())) {
            throw new ComponentConfigError(`${key} must use http(s) or a same-site path`, {
              code: "invalid_component_config",
              details: { field: `items[${index}].${key}` },
            });
          }
          if (typeof raw === "string" && raw.trim().startsWith("//")) {
            throw new ComponentConfigError(`${key} must use http(s) or a same-site path`, {
              code: "invalid_component_config",
              details: { field: `items[${index}].${key}` },
            });
          }
          if (out[key] !== undefined && out[key] !== null && out[key] !== "") {
            out[key] = normalizeQrCodeTarget(out[key], `items[${index}].${key}`);
          } else if (out[key] === "") {
            out[key] = "";
          }
        }
        return out;
      });
    }
  }
  if (type === "Team" && isComponentTeamEnabled()) {
    if (Array.isArray(merged.items)) {
      merged.items = merged.items.map((item, index) => {
        const out = { ...item };
        const rawImage = props?.items?.[index]?.imageUrl ?? out.imageUrl;
        const rawProfile = props?.items?.[index]?.profileUrl ?? out.profileUrl;
        for (const [raw, field] of [
          [rawImage, `items[${index}].imageUrl`],
          [rawProfile, `items[${index}].profileUrl`],
        ]) {
          if (typeof raw === "string" && /^\s*(javascript|data):/i.test(raw.trim())) {
            throw new ComponentConfigError(`${field} must use http(s) or a same-site path`, {
              code: "invalid_component_config",
              details: { field },
            });
          }
        }
        if (out.imageUrl !== undefined && out.imageUrl !== null && out.imageUrl !== "") {
          out.imageUrl = normalizeQrCodeTarget(out.imageUrl, `items[${index}].imageUrl`);
        } else if (out.imageUrl === "") {
          out.imageUrl = "";
        }
        if (out.profileUrl !== undefined && out.profileUrl !== null && out.profileUrl !== "") {
          out.profileUrl = normalizeQrCodeTarget(out.profileUrl, `items[${index}].profileUrl`);
        } else if (out.profileUrl === "") {
          out.profileUrl = "";
        }
        return out;
      });
    }
  }
  if (type === "Stats" && isComponentStatsEnabled()) {
    if (merged.showStatsSection !== undefined && typeof merged.showStatsSection !== "boolean") {
      throw new ComponentConfigError("showStatsSection must be a boolean", {
        code: "invalid_component_config",
        details: { field: "showStatsSection" },
      });
    }
    const vis = merged.visibility;
    if (vis !== undefined && vis !== null) {
      if (typeof vis !== "object" || Array.isArray(vis)) {
        throw new ComponentConfigError("visibility must be an object", {
          code: "invalid_component_config",
          details: { field: "visibility" },
        });
      }
      for (const key of ["yearsExperience", "patientsServed", "successRate", "doctorsCount"]) {
        if (vis[key] !== undefined && typeof vis[key] !== "boolean") {
          throw new ComponentConfigError(`visibility.${key} must be a boolean`, {
            code: "invalid_component_config",
            details: { field: `visibility.${key}` },
          });
        }
      }
    }
  }
  if (type === "VideoEmbed" && isComponentVideoEnabled()) {
    if (merged.embedUrl) {
      merged.embedUrl = normalizeVideoEmbedUrl(merged.embedUrl, "embedUrl");
    } else {
      merged.embedUrl = "";
    }
    for (const field of ["videoUrl", "posterImageUrl"]) {
      const raw = props?.[field] ?? merged[field];
      if (typeof raw === "string" && /^\s*(javascript|data):/i.test(raw.trim())) {
        throw new ComponentConfigError(`${field} must use http or https`, {
          code: "invalid_component_config",
          details: { field },
        });
      }
      if (merged[field]) {
        merged[field] = validateHttpUrlWithHost(merged[field], field);
      } else {
        merged[field] = "";
      }
    }
  }
  if (type === "Blog") {
    if (Array.isArray(merged.posts)) {
      merged.posts = merged.posts.map((post, index) => {
        const out = { ...post };
        const rawImage = props?.posts?.[index]?.image ?? out.image;
        const rawUrl = props?.posts?.[index]?.url ?? out.url;
        for (const [raw, field] of [
          [rawImage, `posts[${index}].image`],
          [rawUrl, `posts[${index}].url`],
        ]) {
          if (typeof raw === "string" && /^\s*(javascript|data):/i.test(raw.trim())) {
            throw new ComponentConfigError(`${field} must use http(s) or a same-site path`, {
              code: "invalid_component_config",
              details: { field },
            });
          }
        }
        if (out.image !== undefined && out.image !== null && out.image !== "") {
          out.image = normalizeQrCodeTarget(out.image, `posts[${index}].image`);
        } else if (out.image === "") {
          out.image = "";
        }
        if (out.url !== undefined && out.url !== null && out.url !== "") {
          out.url = normalizeQrCodeTarget(out.url, `posts[${index}].url`);
        } else if (out.url === "") {
          out.url = "";
        }
        return out;
      });
    }
  }
  if (type === "BookingRequest") {
    try {
      merged.timezone = assertValidIanaTimezone(merged.timezone, "timezone");
    } catch (err) {
      throw new ComponentConfigError(err.message, {
        code: "invalid_component_config",
        details: { field: "timezone" },
      });
    }
    if (Array.isArray(merged.services)) {
      merged.services = merged.services.map((entry, index) => {
        const name = typeof entry === "string" ? entry : entry?.name;
        validateTextValue(name, { maxLength: 80 }, `services[${index}].name`, { required: true });
        return { name: String(name).trim() };
      });
    }
  }
  if (type === "SocialLinks") {
    const platforms = merged.platforms;
    if (platforms && typeof platforms === "object" && !Array.isArray(platforms)) {
      for (const key of Object.keys(platforms)) {
        if (key === "__proto__" || key === "constructor") {
          throw new ComponentConfigError(`Invalid prop at platforms.${key}`, {
            code: "invalid_component_config",
            details: { field: `platforms.${key}` },
          });
        }
      }
    }
  }

  const stripped = stripPropsAgainstFields(entry.fields, merged);
  const withId = props?.id ? { ...stripped, id: props.id } : stripped;
  const sectionData = propsToSectionData(withId);

  const sizeBytes = configSizeBytes(sectionData);
  if (sizeBytes > MAX_CONFIG_BYTES) {
    throw new ComponentConfigError("Component props exceed size limit", {
      code: "component_config_too_large",
      details: { maxBytes: MAX_CONFIG_BYTES, sizeBytes },
    });
  }

  return sectionData;
}

function validateComponentConfig(typeOrLegacyId, configOrProps) {
  return validateComponentProps(typeOrLegacyId, configOrProps);
}

module.exports = {
  ComponentConfigError,
  MAX_CONFIG_BYTES,
  getConfigJsonSchema,
  validateComponentProps,
  validateComponentConfig,
  normalizeQrCodeTarget,
  validateHttpUrlWithHost,
  validateSameSitePath,
};