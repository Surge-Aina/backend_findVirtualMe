const { getDomainProviderName } = require("../../shared/config/domainProvider");
const vercelService = require("./vercel.service");
const cloudflareService = require("./cloudflare.service");

function getHostingDomainProvider() {
  if (getDomainProviderName() === "cloudflare") {
    return cloudflareService;
  }
  return vercelService;
}

module.exports = {
  getHostingDomainProvider,
};