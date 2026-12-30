const { isAuthUsernameLoginEnabled } = require("../authUsernameLogin");

describe("authUsernameLogin flag", () => {
  const key = "FEATURE_AUTH_USERNAME_LOGIN_ENABLED";

  it("is true only when FEATURE_AUTH_USERNAME_LOGIN_ENABLED is exactly true", () => {
    expect(isAuthUsernameLoginEnabled({ [key]: undefined })).toBe(false);
    expect(isAuthUsernameLoginEnabled({ [key]: "" })).toBe(false);
    expect(isAuthUsernameLoginEnabled({ [key]: "false" })).toBe(false);
    expect(isAuthUsernameLoginEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isAuthUsernameLoginEnabled({ [key]: "true" })).toBe(true);
  });
});