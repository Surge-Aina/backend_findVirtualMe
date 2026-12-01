function getDomainProviderName() {
  const raw = String(process.env.DOMAIN_PROVIDER || "vercel")
    .trim()
    .toLowerCase();
  return raw === "cloudflare" ? "cloudflare" : "vercel";
}

function isCloudflareDomainProvider() {
  return getDomainProviderName() === "cloudflare";
}

module.exports = {
  getDomainProviderName,
  isCloudflareDomainProvider,
};