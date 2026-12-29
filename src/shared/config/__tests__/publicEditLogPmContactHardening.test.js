const {
  isPublicEditLogPmContactHardeningEnabled,
} = require("../publicEditLogPmContactHardening");

describe("publicEditLogPmContactHardening config", () => {
  const key = "FEATURE_PUBLIC_EDITLOG_PM_CONTACT_HARDENING_ENABLED";

  afterEach(() => {
    delete process.env[key];
  });

  it("is off unless env is exactly true", () => {
    expect(isPublicEditLogPmContactHardeningEnabled({})).toBe(false);
    expect(isPublicEditLogPmContactHardeningEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isPublicEditLogPmContactHardeningEnabled({ [key]: "1" })).toBe(false);
    expect(isPublicEditLogPmContactHardeningEnabled({ [key]: "true" })).toBe(true);
  });
});