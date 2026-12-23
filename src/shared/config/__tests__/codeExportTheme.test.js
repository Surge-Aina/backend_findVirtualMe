const { isCodeExportThemeEnabled } = require("../codeExportTheme");

describe("codeExportTheme flag", () => {
  it("requires FEATURE_CODE_EXPORT_ENABLED and FEATURE_CODE_EXPORT_THEME_ENABLED", () => {
    expect(
      isCodeExportThemeEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_THEME_ENABLED: "true",
      })
    ).toBe(true);
    expect(
      isCodeExportThemeEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_THEME_ENABLED: "false",
      })
    ).toBe(false);
    expect(
      isCodeExportThemeEnabled({
        FEATURE_CODE_EXPORT_THEME_ENABLED: "true",
      })
    ).toBe(false);
    expect(
      isCodeExportThemeEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "TRUE",
        FEATURE_CODE_EXPORT_THEME_ENABLED: "true",
      })
    ).toBe(false);
  });
});