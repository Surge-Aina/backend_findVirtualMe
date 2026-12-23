const { isMcpReadinessToolEnabled } = require("../mcpReadinessTool");

describe("mcpReadinessTool flag", () => {
  it("is false unless FEATURE_MCP_READINESS_TOOL_ENABLED is exactly true", () => {
    expect(isMcpReadinessToolEnabled({ FEATURE_MCP_READINESS_TOOL_ENABLED: "" })).toBe(false);
    expect(isMcpReadinessToolEnabled({})).toBe(false);
    expect(isMcpReadinessToolEnabled({ FEATURE_MCP_READINESS_TOOL_ENABLED: "false" })).toBe(
      false
    );
    expect(isMcpReadinessToolEnabled({ FEATURE_MCP_READINESS_TOOL_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpReadinessToolEnabled({ FEATURE_MCP_READINESS_TOOL_ENABLED: "true" })).toBe(true);
  });
});