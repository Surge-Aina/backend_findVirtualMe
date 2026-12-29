const { isPublicBulkReadPrivacyEnabled } = require("../publicBulkReadPrivacy");
const {
  assertOptionalQueryString,
  PublicBulkReadQueryError,
} = require("../../publicBulkReadPrivacy");

describe("publicBulkReadPrivacy flag", () => {
  const key = "FEATURE_PUBLIC_BULK_READ_PRIVACY_ENABLED";

  afterEach(() => {
    delete process.env[key];
  });

  it("is true only when FEATURE_PUBLIC_BULK_READ_PRIVACY_ENABLED is exactly true", () => {
    expect(isPublicBulkReadPrivacyEnabled({})).toBe(false);
    expect(isPublicBulkReadPrivacyEnabled({ [key]: "false" })).toBe(false);
    expect(isPublicBulkReadPrivacyEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isPublicBulkReadPrivacyEnabled({ [key]: "true" })).toBe(true);
  });

  it("rejects non-string query values without echoing them", () => {
    expect(() => assertOptionalQueryString({ evil: true })).toThrow(PublicBulkReadQueryError);
    expect(() => assertOptionalQueryString(["x"])).toThrow(PublicBulkReadQueryError);
    expect(assertOptionalQueryString("507f1f77bcf86cd799439011")).toBe(
      "507f1f77bcf86cd799439011"
    );
  });
});