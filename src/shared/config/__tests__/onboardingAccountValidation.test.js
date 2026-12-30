const { isOnboardingAccountValidationEnabled } = require("../onboardingAccountValidation");

describe("onboardingAccountValidation flag", () => {
  const key = "FEATURE_ONBOARDING_ACCOUNT_VALIDATION_ENABLED";

  it("is true only when FEATURE_ONBOARDING_ACCOUNT_VALIDATION_ENABLED is exactly true", () => {
    expect(isOnboardingAccountValidationEnabled({ [key]: undefined })).toBe(false);
    expect(isOnboardingAccountValidationEnabled({ [key]: "" })).toBe(false);
    expect(isOnboardingAccountValidationEnabled({ [key]: "false" })).toBe(false);
    expect(isOnboardingAccountValidationEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isOnboardingAccountValidationEnabled({ [key]: "true" })).toBe(true);
  });
});