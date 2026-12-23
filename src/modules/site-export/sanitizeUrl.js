const FORBIDDEN_PREFIXES = /^(javascript:|data:|vbscript:)/i;
const SCHEME_PREFIX = /^[a-z][a-z0-9+.-]*:/i;
const PATH_SEGMENT = /^[a-zA-Z0-9_.~%-]*$/;
const PATH_QUERY = /^[a-zA-Z0-9&=%_.~+-]*$/;
const PATH_FRAGMENT = /^[a-zA-Z0-9_.~%-]*$/;
const ENCODED_SLASH_OR_BACKSLASH = /%(?:2f|5c)/i;
const ENCODED_PATH_TRAVERSAL_MARKERS = [
  /%2e%2e/i,
  /%252e%252e/i,
  /\.\.%2f/i,
  /\.\.%5c/i,
  /%2e%2e%2f/i,
  /%2e%2e%5c/i,
];

function hasEncodedTraversalMarkers(pathPart) {
  const lower = String(pathPart).toLowerCase();
  for (const marker of ENCODED_PATH_TRAVERSAL_MARKERS) {
    if (marker.test(lower)) return true;
  }
  return false;
}

function decodeUrlPathSegment(segment) {
  try {
    return decodeURIComponent(String(segment).replace(/\+/g, " "));
  } catch (_err) {
    return null;
  }
}

function decodeUrlPathSegmentDeep(segment) {
  let decoded = String(segment);
  for (let i = 0; i < 4; i += 1) {
    const next = decodeUrlPathSegment(decoded);
    if (next === null) return null;
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

function splitPathQueryHash(path) {
  const hashIdx = path.indexOf("#");
  const withoutHash = hashIdx >= 0 ? path.slice(0, hashIdx) : path;
  const fragment = hashIdx >= 0 ? path.slice(hashIdx + 1) : null;
  const qIdx = withoutHash.indexOf("?");
  const pathPart = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
  const query = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : null;
  return { pathPart, query, fragment };
}

function isSafeSameSitePath(path) {
  if (typeof path !== "string" || path.length > 512) return false;
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  if (path.length < 2 || path[1] === "/") return false;

  const { pathPart, query, fragment } = splitPathQueryHash(path);
  const pathLower = pathPart.toLowerCase();

  if (hasEncodedTraversalMarkers(pathPart)) return false;
  if (ENCODED_SLASH_OR_BACKSLASH.test(pathLower)) return false;

  const segments = pathPart.split("/").slice(1);
  for (const seg of segments) {
    if (seg === ".." || seg === ".") return false;
    if (ENCODED_SLASH_OR_BACKSLASH.test(seg.toLowerCase())) return false;
    if (!PATH_SEGMENT.test(seg)) return false;
    const decoded = decodeUrlPathSegmentDeep(seg);
    if (decoded === null) return false;
    if (decoded === ".." || decoded === ".") return false;
    if (decoded.includes("/") || decoded.includes("\\")) return false;
  }

  if (query !== null) {
    if (query.length > 512) return false;
    if (!PATH_QUERY.test(query)) return false;
  }
  if (fragment !== null && fragment !== "") {
    if (fragment.length > 512) return false;
    if (!PATH_FRAGMENT.test(fragment)) return false;
  }

  return true;
}

/**
 * @param {string} href
 * @returns {string|null}
 */
function hasForbiddenScheme(value) {
  const trimmed = String(value).trim();
  if (!trimmed) return true;
  if (FORBIDDEN_PREFIXES.test(trimmed)) return true;
  const deobfuscated = trimmed.replace(/[\s\u0000-\u001f]+/g, "");
  return Boolean(deobfuscated && FORBIDDEN_PREFIXES.test(deobfuscated));
}

function sanitizeExportUrl(href) {
  if (href === undefined || href === null) return null;
  const trimmed = String(href).trim();
  if (!trimmed || hasForbiddenScheme(trimmed)) return null;
  if (trimmed.startsWith("//")) return null;

  if (trimmed.startsWith("/")) {
    return isSafeSameSitePath(trimmed) ? trimmed : null;
  }

  let toParse = trimmed;
  if (!SCHEME_PREFIX.test(trimmed)) {
    toParse = `https://${trimmed}`;
  }

  let parsed;
  try {
    parsed = new URL(toParse);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (!parsed.hostname) return null;
  return parsed.href;
}

module.exports = {
  sanitizeExportUrl,
  isSafeSameSitePath,
  hasForbiddenScheme,
  decodeUrlPathSegmentDeep,
};