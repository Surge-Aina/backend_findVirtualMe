function isSensitivePublicDataKey(key) {
  if (typeof key !== "string") return false;
  if (key === "__v") return true;
  if (key.startsWith("_")) return true;
  const lower = key.toLowerCase();
  if (lower.startsWith("owner")) return true;
  const sensitiveFragments = [
    "token",
    "secret",
    "password",
    "apikey",
    "api_key",
    "credential",
  ];
  return sensitiveFragments.some((frag) => lower.includes(frag));
}

/** Recursively removes internal / owner / credential fields from public section payloads. */
function scrubPublicSectionData(value, depth = 0) {
  const MAX_DEPTH = 32;
  if (depth > MAX_DEPTH) return null;
  if (Array.isArray(value)) {
    return value.map((entry) => scrubPublicSectionData(entry, depth + 1));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (isSensitivePublicDataKey(key)) continue;
    out[key] = scrubPublicSectionData(val, depth + 1);
  }
  return out;
}

module.exports = {
  isSensitivePublicDataKey,
  scrubPublicSectionData,
};