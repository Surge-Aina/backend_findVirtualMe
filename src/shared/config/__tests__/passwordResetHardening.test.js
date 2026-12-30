const { isPasswordResetHardeningEnabled } = require("../passwordResetHardening");

describe("passwordResetHardening flag", () => {
  const key = "FEATURE_PASSWORD_RESET_HARDENING_ENABLED";

  it("is true only when FEATURE_PASSWORD_RESET_HARDENING_ENABLED is exactly true", () => {
    expect(isPasswordResetHardeningEnabled({ [key]: undefined })).toBe(false);
    expect(isPasswordResetHardeningEnabled({ [key]: "" })).toBe(false);
    expect(isPasswordResetHardeningEnabled({ [key]: "false" })).toBe(false);
    expect(isPasswordResetHardeningEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isPasswordResetHardeningEnabled({ [key]: "true" })).toBe(true);
  });
});