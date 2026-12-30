const mongoose = require("mongoose");
const Portfolio = require("../portfolios/models/Portfolio");
const DomainRoute = require("../domains/DomainRouter/DomainRouter.model");
const User = require("../../shared/models/User");
const { normalizeDomain } = require("../domains/DomainRouter/utils/domainHelpers");
const { validateCustomDomainHostname } = require("../domains/customDomainHostname");
const { presentationForStoredDomain } = require("../domains/domainPresentation");
const { isByodReadStatusHardeningEnabled } = require("../../shared/config/byodReadStatusHardening");
const { routeOnlySiteDomainStatus } = require("../domains/routeOnlyDomainPresentation");
const { getDomainProviderName } = require("../../shared/config/domainProvider");

async function resolveAllowedPortfolioIds({ ownerId, onlySiteId, siteId }) {
  const filter = { owner: ownerId };
  if (onlySiteId) {
    if (!mongoose.isValidObjectId(onlySiteId)) return [];
    filter._id = onlySiteId;
  }

  const portfolios = await Portfolio.find(filter).select("_id").lean();
  const allowedIds = portfolios.map((doc) => String(doc._id));

  if (!siteId) return allowedIds;
  if (!mongoose.isValidObjectId(siteId)) return [];
  const normalizedSiteId = String(siteId);
  return allowedIds.includes(normalizedSiteId) ? [normalizedSiteId] : [];
}

function isPortfolioAllowed(portfolioIds, portfolioId) {
  return portfolioIds.includes(String(portfolioId));
}

function toListItem({ domain, siteId, type, status, dnsConfigured, provider, isActive }) {
  return {
    domain,
    siteId: String(siteId),
    type: type || "platform",
    status: status || "pending",
    dnsConfigured: Boolean(dnsConfigured),
    provider: provider || "vercel",
    isActive: Boolean(isActive),
  };
}

function listItemFromUserDomain(entry, siteId) {
  const presented = presentationForStoredDomain(entry);
  const normalized = normalizeDomain(entry.domain);
  if (!normalized) return null;
  const activeStatus = presented.status || entry.status || "pending";
  return toListItem({
    domain: normalized,
    siteId,
    type: entry.type,
    status: activeStatus,
    dnsConfigured: presented.dnsConfigured ?? entry.dnsConfigured,
    provider: presented.provider,
    isActive: activeStatus === "active" || presented.dnsConfigured === true,
  });
}

function listItemFromRoute(route, userDomains = null) {
  const normalized = normalizeDomain(route.domain);
  if (!normalized) return null;
  if (isByodReadStatusHardeningEnabled() && userDomains) {
    const routeOnly = routeOnlySiteDomainStatus(route, userDomains);
    if (routeOnly) {
      return toListItem({
        domain: normalized,
        siteId: route.portfolioId,
        type: "byod",
        status: routeOnly.status,
        dnsConfigured: false,
        provider: routeOnly.provider,
        isActive: routeOnly.isActive,
      });
    }
  }
  return toListItem({
    domain: normalized,
    siteId: route.portfolioId,
    type: "byod",
    status: route.isActive ? "active" : "inactive",
    dnsConfigured: false,
    provider: isByodReadStatusHardeningEnabled() ? getDomainProviderName() : "vercel",
    isActive: route.isActive,
  });
}

function statusFromUserDomain(entry, siteId) {
  const presented = presentationForStoredDomain(entry);
  const normalized = normalizeDomain(entry.domain);
  if (!normalized) return null;
  const activeStatus = presented.status || entry.status || "pending";
  const item = toListItem({
    domain: normalized,
    siteId,
    type: entry.type,
    status: activeStatus,
    dnsConfigured: presented.dnsConfigured ?? entry.dnsConfigured,
    provider: presented.provider,
    isActive: activeStatus === "active" || presented.dnsConfigured === true,
  });
  return {
    ...item,
    records: presented.records,
    instructions: presented.instructions,
    apexGuidance: presented.apexGuidance,
    registeredAt: entry.registeredAt || presented.registeredAt,
    expiresAt: entry.expiresAt || presented.expiresAt,
  };
}

function statusFromRoute(route, userDomains = null) {
  const base = listItemFromRoute(route, userDomains);
  if (!base) return null;
  return { ...base, records: undefined, instructions: undefined, apexGuidance: undefined };
}

async function listDomains({ ownerId, onlySiteId, siteId }) {
  const portfolioIds = await resolveAllowedPortfolioIds({ ownerId, onlySiteId, siteId });
  if (siteId && portfolioIds.length === 0) {
    return { domains: [] };
  }
  if (portfolioIds.length === 0) {
    return { domains: [] };
  }

  const byDomain = new Map();

  const user = await User.findById(ownerId).select("domains").lean();
  for (const entry of user?.domains || []) {
    const pid = entry?.portfolioId ? String(entry.portfolioId) : "";
    if (!isPortfolioAllowed(portfolioIds, pid)) continue;
    const item = listItemFromUserDomain(entry, pid);
    if (!item) continue;
    byDomain.set(item.domain, item);
  }

  const routes = await DomainRoute.find({
    userId: ownerId,
    portfolioId: { $in: portfolioIds },
  })
    .select("domain portfolioId isActive")
    .lean();

  const userDomains = user?.domains || [];

  for (const route of routes) {
    const item = listItemFromRoute(route, userDomains);
    if (!item) continue;
    if (!byDomain.has(item.domain)) {
      byDomain.set(item.domain, item);
    }
  }

  const domains = [...byDomain.values()].sort((a, b) => a.domain.localeCompare(b.domain));
  return { domains };
}

async function getDomainStatus({ ownerId, onlySiteId, domain }) {
  const validated = validateCustomDomainHostname(
    normalizeDomain(domain) || String(domain || "").trim().toLowerCase().replace(/^www\./, "")
  );
  if (!validated.ok) {
    return null;
  }
  const hostname = validated.hostname;

  const portfolioIds = await resolveAllowedPortfolioIds({ ownerId, onlySiteId, siteId: null });
  if (portfolioIds.length === 0) return null;

  const user = await User.findById(ownerId).select("domains").lean();
  for (const entry of user?.domains || []) {
    const pid = entry?.portfolioId ? String(entry.portfolioId) : "";
    if (!isPortfolioAllowed(portfolioIds, pid)) continue;
    if (normalizeDomain(entry.domain) !== hostname) continue;
    return statusFromUserDomain(entry, pid);
  }

  const route = await DomainRoute.findOne({
    userId: ownerId,
    domain: hostname,
    portfolioId: { $in: portfolioIds },
  })
    .select("domain portfolioId isActive")
    .lean();

  if (!route) return null;
  return statusFromRoute(route, user?.domains || []);
}

module.exports = {
  listDomains,
  getDomainStatus,
  resolveAllowedPortfolioIds,
};