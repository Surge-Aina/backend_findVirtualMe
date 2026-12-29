const { isMcpThemePatchEnabled } = require("../mcpThemePatch");

describe("mcpThemePatch flag", () => {
  const key = "FEATURE_MCP_THEME_PATCH_ENABLED";

  afterEach(() => {
    delete process.env[key];
  });

  it("is true only when FEATURE_MCP_THEME_PATCH_ENABLED is exactly true", () => {
    expect(isMcpThemePatchEnabled({})).toBe(false);
    expect(isMcpThemePatchEnabled({ [key]: "false" })).toBe(false);
    expect(isMcpThemePatchEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isMcpThemePatchEnabled({ [key]: "true " })).toBe(false);
    expect(isMcpThemePatchEnabled({ [key]: "true" })).toBe(true);
  });
});