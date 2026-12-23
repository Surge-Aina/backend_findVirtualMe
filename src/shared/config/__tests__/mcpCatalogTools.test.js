const { isMcpCatalogToolsEnabled } = require("../mcpCatalogTools");

describe("mcpCatalogTools flag", () => {
  it("is false unless FEATURE_MCP_CATALOG_TOOLS_ENABLED is exactly true", () => {
    expect(isMcpCatalogToolsEnabled({ FEATURE_MCP_CATALOG_TOOLS_ENABLED: "" })).toBe(false);
    expect(isMcpCatalogToolsEnabled({})).toBe(false);
    expect(isMcpCatalogToolsEnabled({ FEATURE_MCP_CATALOG_TOOLS_ENABLED: "false" })).toBe(
      false
    );
    expect(isMcpCatalogToolsEnabled({ FEATURE_MCP_CATALOG_TOOLS_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpCatalogToolsEnabled({ FEATURE_MCP_CATALOG_TOOLS_ENABLED: "true" })).toBe(true);
  });
});