const { isMcpSectionDetailEnabled } = require("../mcpSectionDetail");

describe("mcpSectionDetail", () => {
  it("is true only when FEATURE_MCP_SECTION_DETAIL_ENABLED is exactly true", () => {
    expect(isMcpSectionDetailEnabled({})).toBe(false);
    expect(isMcpSectionDetailEnabled({ FEATURE_MCP_SECTION_DETAIL_ENABLED: "" })).toBe(false);
    expect(isMcpSectionDetailEnabled({ FEATURE_MCP_SECTION_DETAIL_ENABLED: "FALSE" })).toBe(
      false
    );
    expect(isMcpSectionDetailEnabled({ FEATURE_MCP_SECTION_DETAIL_ENABLED: "true" })).toBe(true);
  });
});