const { isPublicPortfolioPrivacyEnabled } = require("../publicPortfolioPrivacy");

describe("publicPortfolioPrivacy flag", () => {
  const key = "FEATURE_PUBLIC_PORTFOLIO_PRIVACY_ENABLED";

  afterEach(() => {
    delete process.env[key];
  });

  it("is true only when FEATURE_PUBLIC_PORTFOLIO_PRIVACY_ENABLED is exactly true", () => {
    expect(isPublicPortfolioPrivacyEnabled({})).toBe(false);
    expect(isPublicPortfolioPrivacyEnabled({ [key]: "false" })).toBe(false);
    expect(isPublicPortfolioPrivacyEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isPublicPortfolioPrivacyEnabled({ [key]: "true" })).toBe(true);
  });
});
