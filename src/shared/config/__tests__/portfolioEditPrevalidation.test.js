const { isPortfolioEditPrevalidationEnabled } = require("../portfolioEditPrevalidation");

describe("portfolioEditPrevalidation flag", () => {
  const key = "FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED";

  it("is true only when FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED is exactly true", () => {
    expect(isPortfolioEditPrevalidationEnabled({ [key]: undefined })).toBe(false);
    expect(isPortfolioEditPrevalidationEnabled({ [key]: "" })).toBe(false);
    expect(isPortfolioEditPrevalidationEnabled({ [key]: "false" })).toBe(false);
    expect(isPortfolioEditPrevalidationEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isPortfolioEditPrevalidationEnabled({ [key]: "true" })).toBe(true);
  });
});