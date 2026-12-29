const { isVersionRestoreStabilityEnabled } = require("../versionRestoreStability");

describe("versionRestoreStability", () => {
  it("is true only when FEATURE_VERSION_RESTORE_STABILITY_ENABLED is exactly true", () => {
    expect(isVersionRestoreStabilityEnabled({})).toBe(false);
    expect(
      isVersionRestoreStabilityEnabled({ FEATURE_VERSION_RESTORE_STABILITY_ENABLED: "" })
    ).toBe(false);
    expect(
      isVersionRestoreStabilityEnabled({ FEATURE_VERSION_RESTORE_STABILITY_ENABLED: "false" })
    ).toBe(false);
    expect(
      isVersionRestoreStabilityEnabled({ FEATURE_VERSION_RESTORE_STABILITY_ENABLED: "TRUE" })
    ).toBe(false);
    expect(
      isVersionRestoreStabilityEnabled({ FEATURE_VERSION_RESTORE_STABILITY_ENABLED: "true" })
    ).toBe(true);
  });
});