const { isCodeExportRobotsEnabled } = require("../codeExportRobots");

describe("codeExportRobots", () => {
  it("is false unless FEATURE_CODE_EXPORT_ROBOTS_ENABLED is exactly true with code export on", () => {
    expect(
      isCodeExportRobotsEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_ROBOTS_ENABLED: "",
      })
    ).toBe(false);
    expect(
      isCodeExportRobotsEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_ROBOTS_ENABLED: "false",
      })
    ).toBe(false);
    expect(
      isCodeExportRobotsEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_ROBOTS_ENABLED: "TRUE",
      })
    ).toBe(false);
    expect(
      isCodeExportRobotsEnabled({
        FEATURE_CODE_EXPORT_ROBOTS_ENABLED: "true",
      })
    ).toBe(false);
    expect(
      isCodeExportRobotsEnabled({
        FEATURE_CODE_EXPORT_ENABLED: "true",
        FEATURE_CODE_EXPORT_ROBOTS_ENABLED: "true",
      })
    ).toBe(true);
  });
});