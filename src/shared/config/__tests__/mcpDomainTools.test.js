const { isMcpDomainToolsEnabled } = require("../mcpDomainTools");

describe("mcpDomainTools flag", () => {
  it("is off unless env is exactly true", () => {
    expect(isMcpDomainToolsEnabled({ FEATURE_MCP_DOMAIN_TOOLS_ENABLED: "" })).toBe(false);
    expect(isMcpDomainToolsEnabled({})).toBe(false);
    expect(isMcpDomainToolsEnabled({ FEATURE_MCP_DOMAIN_TOOLS_ENABLED: "false" })).toBe(false);
    expect(isMcpDomainToolsEnabled({ FEATURE_MCP_DOMAIN_TOOLS_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpDomainToolsEnabled({ FEATURE_MCP_DOMAIN_TOOLS_ENABLED: "1" })).toBe(false);
    expect(isMcpDomainToolsEnabled({ FEATURE_MCP_DOMAIN_TOOLS_ENABLED: "true" })).toBe(true);
  });
});