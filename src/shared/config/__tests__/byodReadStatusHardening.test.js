const { isByodReadStatusHardeningEnabled } = require("../byodReadStatusHardening");

describe("byodReadStatusHardening flag", () => {
  const key = "FEATURE_BYOD_READ_STATUS_HARDENING_ENABLED";

  it("is true only when FEATURE_BYOD_READ_STATUS_HARDENING_ENABLED is exactly true", () => {
    expect(isByodReadStatusHardeningEnabled({ [key]: undefined })).toBe(false);
    expect(isByodReadStatusHardeningEnabled({ [key]: "false" })).toBe(false);
    expect(isByodReadStatusHardeningEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isByodReadStatusHardeningEnabled({ [key]: "true" })).toBe(true);
  });
});