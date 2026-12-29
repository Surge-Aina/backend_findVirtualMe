const mongoose = require("mongoose");

function normalizeDomain(input) {
  if (!input || typeof input !== "string") return null;

  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
}

function getPortfolioMeta(user, portfolioId) {
  if (!user?.portfolios || !portfolioId) return null;

  const targetId = mongoose.Types.ObjectId.isValid(portfolioId)
    ? portfolioId.toString()
    : null;

  if (!targetId) return null;

  return user.portfolios.find(p =>
    p.portfolioId?.toString() === targetId
  ) || null;
}

function findUserDomainByHostname(domains, requestedHostname) {
  if (!Array.isArray(domains) || !requestedHostname) return null;
  const normalizedRequested = normalizeDomain(requestedHostname);
  if (!normalizedRequested) return null;

  const candidates = domains.filter(
    (entry) => entry?.domain && normalizeDomain(entry.domain) === normalizedRequested
  );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const exact = candidates.find((entry) => entry.domain === requestedHostname);
  if (exact) return exact;

  const lowered = String(requestedHostname).toLowerCase();
  const exactLower = candidates.find((entry) => String(entry.domain).toLowerCase() === lowered);
  return exactLower || candidates[0];
}

function hostnamesMatchForUserDomain(left, right) {
  const a = normalizeDomain(left);
  const b = normalizeDomain(right);
  return Boolean(a && b && a === b);
}

module.exports = {
  normalizeDomain,
  getPortfolioMeta,
  findUserDomainByHostname,
  hostnamesMatchForUserDomain,
};
