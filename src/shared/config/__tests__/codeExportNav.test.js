const { isCodeExportNavEnabled } = require("../codeExportNav");

describe("codeExportNav flag", () => {
  it("is false unless FEATURE_CODE_EXPORT_NAV_ENABLED is exactly true with code export on", () => {
    expect(isCodeExportNavEnabled({})).toBe(false);
    expect(
      isCodeExportNavEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_NAV_ENABLED: "",
      })
    ).toBe(false);
    expect(
      isCodeExportNavEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_NAV_ENABLED: "false",
      })
    ).toBe(false);
    expect(
      isCodeExportNavEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_NAV_ENABLED: "TRUE",
      })
    ).toBe(false);
    expect(
      isCodeExportNavEnabled({
        FEATURE_CODE_EXPORT_NAV_ENABLED: "true",
      })
    ).toBe(false);
    expect(
      isCodeExportNavEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_NAV_ENABLED: "true",
      })
    ).toBe(true);
  });
});