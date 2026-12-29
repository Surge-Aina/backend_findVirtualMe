const { isMcpLayoutToolsEnabled } = require("../mcpLayoutTools");

describe("mcpLayoutTools flag", () => {
  it("is true only when FEATURE_MCP_LAYOUT_TOOLS_ENABLED is exactly true", () => {
    expect(isMcpLayoutToolsEnabled({})).toBe(false);
    expect(isMcpLayoutToolsEnabled({ FEATURE_MCP_LAYOUT_TOOLS_ENABLED: "" })).toBe(false);
    expect(isMcpLayoutToolsEnabled({ FEATURE_MCP_LAYOUT_TOOLS_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpLayoutToolsEnabled({ FEATURE_MCP_LAYOUT_TOOLS_ENABLED: "true" })).toBe(true);
  });
});