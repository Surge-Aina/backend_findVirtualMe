const { redactPiiForLog, PII_ROOT_KEYS } = require("../sharedAdminPii");

const INBOUND_STRIP_KEYS = new Set([
  ...PII_ROOT_KEYS,
  "name",
  "firstName",
  "lastName",
  "address",
  "shippingAddress",
  "notes",
  "company",
]);

function stripPiiFromObject(value, depth = 0) {
  if (depth > 8 || value == null) return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripPiiFromObject(item, depth + 1));
  }
  if (typeof value !== "object") return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (INBOUND_STRIP_KEYS.has(key)) continue;
    out[key] = stripPiiFromObject(child, depth + 1);
  }
  return out;
}

function sanitizeInboundEnvelope(envelope) {
  if (!envelope || typeof envelope !== "object") return {};
  return stripPiiFromObject(envelope);
}

function logIntegrationEvent(ids) {
  console.info("shared_admin_integration_event", redactPiiForLog(ids));
}

module.exports = {
  sanitizeInboundEnvelope,
  stripPiiFromObject,
  logIntegrationEvent,
};