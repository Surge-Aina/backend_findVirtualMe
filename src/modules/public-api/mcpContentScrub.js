const { isOnboardingPrivacyHardeningEnabled } = require("../../shared/config/onboardingPrivacyHardening");
const { scrubPublicSectionData } = require("../../shared/publicDataScrub");

function scrubMcpSiteContentPayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }
  const out = { ...data };
  if (out.content !== undefined) {
    out.content = scrubPublicSectionData(out.content);
  }
  if (out.themeTokens !== undefined) {
    out.themeTokens = scrubPublicSectionData(out.themeTokens);
  }
  if (out.site && typeof out.site === "object" && !Array.isArray(out.site)) {
    const site = { ...out.site };
    if (site.content !== undefined) {
      site.content = scrubPublicSectionData(site.content);
    }
    out.site = site;
  }
  return out;
}

function scrubMcpSiteToolsResponse(data) {
  if (!isOnboardingPrivacyHardeningEnabled()) {
    return data;
  }
  return scrubMcpSiteContentPayload(data);
}

module.exports = {
  scrubPublicSectionData,
  scrubMcpSiteContentPayload,
  scrubMcpSiteToolsResponse,
};