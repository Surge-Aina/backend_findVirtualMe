/** Fields marked x-pii in shared-admin OpenAPI; omit from structured logs. */
const PII_ROOT_KEYS = new Set([
  "q",
  "firstName",
  "lastName",
  "email",
  "phone",
  "shippingAddress",
  "customerName",
  "customerEmail",
  "customerPhone",
  "customerAddress",
  "customerFirstName",
  "customerLastName",
  "searchTokens",
  "note",
]);

function redactPiiValue(key, value) {
  if (PII_ROOT_KEYS.has(key)) return "[redacted]";
  if (key === "shippingAddress" && value && typeof value === "object") {
    return "[redacted]";
  }
  return value;
}

function redactPiiForLog(payload, depth = 0) {
  if (depth > 4 || payload == null) return payload;
  if (Array.isArray(payload)) {
    return payload.map((item) => redactPiiForLog(item, depth + 1));
  }
  if (typeof payload !== "object") return payload;
  const out = {};
  for (const [key, value] of Object.entries(payload)) {
    if (PII_ROOT_KEYS.has(key)) {
      out[key] = "[redacted]";
      continue;
    }
    if (value && typeof value === "object") {
      out[key] = redactPiiForLog(value, depth + 1);
    } else {
      out[key] = value;
    }
  }
  return out;
}

module.exports = {
  PII_ROOT_KEYS,
  redactPiiForLog,
  redactPiiValue,
};