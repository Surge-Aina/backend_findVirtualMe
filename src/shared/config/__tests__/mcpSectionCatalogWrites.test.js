const { isMcpSectionCatalogWritesEnabled } = require("../mcpSectionCatalogWrites");

describe("mcpSectionCatalogWrites flag", () => {
  it("is true only when FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED is exactly true", () => {
    expect(isMcpSectionCatalogWritesEnabled({})).toBe(false);
    expect(isMcpSectionCatalogWritesEnabled({ FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED: "" })).toBe(
      false
    );
    expect(isMcpSectionCatalogWritesEnabled({ FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED: "TRUE" })).toBe(
      false
    );
    expect(isMcpSectionCatalogWritesEnabled({ FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED: "true" })).toBe(
      true
    );
  });
});