const { isMcpDesignEditEnabled } = require("../mcpDesignEdit");

describe("mcpDesignEdit flag", () => {
  it("is true only when FEATURE_MCP_DESIGN_EDIT_ENABLED is exactly true", () => {
    expect(isMcpDesignEditEnabled({})).toBe(false);
    expect(isMcpDesignEditEnabled({ FEATURE_MCP_DESIGN_EDIT_ENABLED: "false" })).toBe(false);
    expect(isMcpDesignEditEnabled({ FEATURE_MCP_DESIGN_EDIT_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpDesignEditEnabled({ FEATURE_MCP_DESIGN_EDIT_ENABLED: "true" })).toBe(true);
  });
});