const { isSitePublishStateEnabled } = require("../sitePublishState");

describe("sitePublishState flag", () => {
  const key = "FEATURE_SITE_PUBLISH_STATE_ENABLED";

  it("is true only when FEATURE_SITE_PUBLISH_STATE_ENABLED is exactly true", () => {
    expect(isSitePublishStateEnabled({ [key]: undefined })).toBe(false);
    expect(isSitePublishStateEnabled({ [key]: "false" })).toBe(false);
    expect(isSitePublishStateEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isSitePublishStateEnabled({ [key]: "true" })).toBe(true);
  });
});