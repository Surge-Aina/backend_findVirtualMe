const { isByodCanonicalDomainEnabled } = require("../byodCanonicalDomain");

describe("byodCanonicalDomain flag", () => {
  it("is true only when FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED is exactly true", () => {
    expect(isByodCanonicalDomainEnabled({})).toBe(false);
    expect(isByodCanonicalDomainEnabled({ FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED: "" })).toBe(false);
    expect(isByodCanonicalDomainEnabled({ FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED: "false" })).toBe(false);
    expect(isByodCanonicalDomainEnabled({ FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED: "TRUE" })).toBe(false);
    expect(isByodCanonicalDomainEnabled({ FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED: "true" })).toBe(true);
  });
});