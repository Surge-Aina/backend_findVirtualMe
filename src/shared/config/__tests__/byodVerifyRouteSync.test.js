const { isByodVerifyRouteSyncEnabled } = require("../byodVerifyRouteSync");

describe("byodVerifyRouteSync flag", () => {
  const key = "FEATURE_BYOD_VERIFY_ROUTE_SYNC_ENABLED";

  it("is true only when FEATURE_BYOD_VERIFY_ROUTE_SYNC_ENABLED is exactly true", () => {
    expect(isByodVerifyRouteSyncEnabled({ [key]: undefined })).toBe(false);
    expect(isByodVerifyRouteSyncEnabled({ [key]: "false" })).toBe(false);
    expect(isByodVerifyRouteSyncEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isByodVerifyRouteSyncEnabled({ [key]: "true" })).toBe(true);
  });
});