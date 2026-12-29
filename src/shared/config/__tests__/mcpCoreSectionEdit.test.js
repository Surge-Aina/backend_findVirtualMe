const { isMcpCoreSectionEditEnabled } = require("../mcpCoreSectionEdit");

describe("mcpCoreSectionEdit flag", () => {
  it("is true only when FEATURE_MCP_CORE_SECTION_EDIT_ENABLED is exactly true", () => {
    expect(isMcpCoreSectionEditEnabled({})).toBe(false);
    expect(isMcpCoreSectionEditEnabled({ FEATURE_MCP_CORE_SECTION_EDIT_ENABLED: "true " })).toBe(
      false
    );
    expect(isMcpCoreSectionEditEnabled({ FEATURE_MCP_CORE_SECTION_EDIT_ENABLED: "true" })).toBe(true);
  });
});