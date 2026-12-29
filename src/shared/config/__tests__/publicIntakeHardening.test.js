const { isPublicIntakeHardeningEnabled } = require("../publicIntakeHardening");

describe("publicIntakeHardening", () => {
  it("is true only when FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED is exactly true", () => {
    expect(isPublicIntakeHardeningEnabled({})).toBe(false);
    expect(
      isPublicIntakeHardeningEnabled({ FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED: "TRUE" })
    ).toBe(false);
    expect(
      isPublicIntakeHardeningEnabled({ FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED: "true" })
    ).toBe(true);
  });
});