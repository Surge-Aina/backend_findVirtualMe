const { isMcpSiteDesignSettingsEnabled } = require("../mcpSiteDesignSettings");

describe("mcpSiteDesignSettings flag", () => {
  const key = "FEATURE_MCP_SITE_DESIGN_SETTINGS_ENABLED";

  it("is false unless the env value is exactly true", () => {
    expect(isMcpSiteDesignSettingsEnabled({})).toBe(false);
    expect(isMcpSiteDesignSettingsEnabled({ [key]: "false" })).toBe(false);
    expect(isMcpSiteDesignSettingsEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isMcpSiteDesignSettingsEnabled({ [key]: "true " })).toBe(false);
    expect(isMcpSiteDesignSettingsEnabled({ [key]: "true" })).toBe(true);
  });
});