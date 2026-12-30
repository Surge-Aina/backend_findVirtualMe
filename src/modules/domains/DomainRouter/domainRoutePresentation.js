const INTERNAL_DOMAIN_ROUTE_KEYS = ["activationPendingVerification"];

/** Strip internal DomainRoute fields for API responses while preserving key order. */
function presentDomainRoute(doc) {
  if (!doc || typeof doc !== "object") return doc;

  const plain =
    typeof doc.toObject === "function"
      ? doc.toObject({ virtuals: false })
      : { ...doc };

  for (const key of INTERNAL_DOMAIN_ROUTE_KEYS) {
    delete plain[key];
  }
  return plain;
}

module.exports = {
  presentDomainRoute,
  INTERNAL_DOMAIN_ROUTE_KEYS,
};