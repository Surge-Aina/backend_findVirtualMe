const { isSafeErrorLoggingCoreEnabled } = require("../safeErrorLoggingCore");

describe("safeErrorLoggingCore", () => {
  it("is true only when FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED is exactly true", () => {
    expect(isSafeErrorLoggingCoreEnabled({})).toBe(false);
    expect(
      isSafeErrorLoggingCoreEnabled({ FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED: "" })
    ).toBe(false);
    expect(
      isSafeErrorLoggingCoreEnabled({ FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED: "TRUE" })
    ).toBe(false);
    expect(
      isSafeErrorLoggingCoreEnabled({ FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED: "true" })
    ).toBe(true);
  });
});