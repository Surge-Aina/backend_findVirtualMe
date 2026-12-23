const FORBIDDEN_PREFIXES = /^(javascript:|data:|vbscript:)/i;
const SCHEME_PREFIX = /^[a-z][a-z0-9+.-]*:/i;
const PATH_SEGMENT = /^[a-zA-Z0-9_.~%-]*$/;
const PATH_QUERY = /^[a-zA-Z0-9&=%_.~+-]*$/;
const ENCODED_PATH_TRAVERSAL = /%2e%2e|%252e%252e|\.\.%2f|\.\.%5c|%2e%2e%2f|%2e%2e%5c/i;

function isSafeSameSitePath(path) {
  if (typeof path !== "string" || path.length > 512) return false;
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  if (path.length < 2 || path[1] === "/") return false;

  const qIdx = path.indexOf("?");
  const pathPart = qIdx >= 0 ? path.slice(0, qIdx) : path;
  if (ENCODED_PATH_TRAVERSAL.test(pathPart.toLowerCase())) return false;
  const query = qIdx >= 0 ? path.slice(qIdx + 1) : null;
  const segments = pathPart.split("/").slice(1);
  for (const seg of segments) {
    if (seg === ".." || seg === ".") return false;
    if (!PATH_SEGMENT.test(seg)) return false;
  }
  if (query !== null) {
    if (query.length > 512) return false;
    if (!PATH_QUERY.test(query)) return false;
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
};