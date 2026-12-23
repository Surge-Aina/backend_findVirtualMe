const { isSafeErrorLoggingEnabled } = require("../safeErrorLogging");

describe("safeErrorLogging flag", () => {
  it("is false unless FEATURE_SAFE_ERROR_LOGGING_ENABLED is exactly true", () => {
    expect(isSafeErrorLoggingEnabled({})).toBe(false);
    expect(isSafeErrorLoggingEnabled({ FEATURE_SAFE_ERROR_LOGGING_ENABLED: "" })).toBe(false);
    expect(isSafeErrorLoggingEnabled({ FEATURE_SAFE_ERROR_LOGGING_ENABLED: "false" })).toBe(false);
    expect(isSafeErrorLoggingEnabled({ FEATURE_SAFE_ERROR_LOGGING_ENABLED: "TRUE" })).toBe(false);
    expect(isSafeErrorLoggingEnabled({ FEATURE_SAFE_ERROR_LOGGING_ENABLED: "true" })).toBe(true);
  });
});