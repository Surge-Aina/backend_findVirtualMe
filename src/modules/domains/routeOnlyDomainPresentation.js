const { getDomainProviderName } = require("../../shared/config/domainProvider");
const { normalizeDomain } = require("./DomainRouter/utils/domainHelpers");

function userHasStoredDomainForRoute(userDomains, route) {
  const hostname = normalizeDomain(route?.domain);
  const portfolioId = route?.portfolioId ? String(route.portfolioId) : "";
  if (!hostname || !portfolioId) return false;
  return (userDomains || []).some((entry) => {
    const pid = entry?.portfolioId ? String(entry.portfolioId) : "";
    if (pid !== portfolioId) return false;
    return normalizeDomain(entry.domain) === hostname;
  });
}

/** Route-only BYOD: DomainRoute exists without a matching User.domains entry for the portfolio. */
function routeOnlySiteDomainStatus(route, userDomains) {
  const normalized = normalizeDomain(route?.domain);
  if (!normalized) return null;
  const provider = getDomainProviderName();
  if (!route.isActive) {
    return { status: "inactive", isActive: false, provider };
  }
  if (userHasStoredDomainForRoute(userDomains, route)) {
    return null;
  }
  return { status: "pending", isActive: false, provider };
}

module.exports = {
  routeOnlySiteDomainStatus,
  userHasStoredDomainForRoute,
};