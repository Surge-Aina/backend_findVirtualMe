const { getDomainProviderName } = require("../../shared/config/domainProvider");

function presentationForStoredDomain(entry) {
  if (!entry || typeof entry !== "object") return entry;

  const plain =
    typeof entry.toObject === "function"
      ? entry.toObject({ virtuals: false })
      : { ...entry };

  const provider = plain.hostingProvider || getDomainProviderName();
  const out = { ...plain };
  delete out.hostingProvider;
  delete out.dnsRecords;
  delete out.dnsInstructions;

  out.provider = provider;

  if (Array.isArray(plain.dnsRecords) && plain.dnsRecords.length > 0) {
    out.records = plain.dnsRecords;
  }
  if (plain.dnsInstructions && typeof plain.dnsInstructions === "object") {
    out.instructions = plain.dnsInstructions;
  }
  if (plain.apexGuidance && typeof plain.apexGuidance === "object") {
    out.apexGuidance = plain.apexGuidance;
  }

  return out;
}

function providerMetaFromDomainEntry(entry) {
  const presented = presentationForStoredDomain(entry);
  if (!presented || typeof presented !== "object") return null;
  return {
    provider: presented.provider,
    records: presented.records,
    instructions: presented.instructions,
    apexGuidance: presented.apexGuidance,
    status: presented.status,
    dnsConfigured: presented.dnsConfigured,
  };
}

module.exports = {
  presentationForStoredDomain,
  providerMetaFromDomainEntry,
};