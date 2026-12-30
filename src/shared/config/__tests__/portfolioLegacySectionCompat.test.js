const { isPortfolioLegacySectionCompatEnabled } = require("../portfolioLegacySectionCompat");

describe("portfolioLegacySectionCompat flag", () => {
  const legacyKey = "FEATURE_PORTFOLIO_LEGACY_SECTION_COMPAT_ENABLED";
  const preKey = "FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED";

  it("is true only when both flags are exactly true", () => {
    expect(
      isPortfolioLegacySectionCompatEnabled({
        [legacyKey]: "true",
        [preKey]: "true",
      })
    ).toBe(true);
    expect(
      isPortfolioLegacySectionCompatEnabled({
        [legacyKey]: undefined,
        [preKey]: "true",
      })
    ).toBe(false);
    expect(
      isPortfolioLegacySectionCompatEnabled({
        [legacyKey]: "false",
        [preKey]: "true",
      })
    ).toBe(false);
    expect(
      isPortfolioLegacySectionCompatEnabled({
        [legacyKey]: "TRUE",
        [preKey]: "true",
      })
    ).toBe(false);
    expect(
      isPortfolioLegacySectionCompatEnabled({
        [legacyKey]: "true",
        [preKey]: "false",
      })
    ).toBe(false);
    expect(
      isPortfolioLegacySectionCompatEnabled({
        [legacyKey]: "true",
        [preKey]: undefined,
      })
    ).toBe(false);
  });
});