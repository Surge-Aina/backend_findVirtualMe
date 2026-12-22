const { isMcpOnboardingToolsEnabled } = require("../mcpOnboardingTools");

describe("mcpOnboardingTools flag", () => {
  it("is false unless FEATURE_MCP_ONBOARDING_TOOLS_ENABLED is exactly true", () => {
    expect(isMcpOnboardingToolsEnabled({ FEATURE_MCP_ONBOARDING_TOOLS_ENABLED: "" })).toBe(false);
    expect(isMcpOnboardingToolsEnabled({})).toBe(false);
    expect(isMcpOnboardingToolsEnabled({ FEATURE_MCP_ONBOARDING_TOOLS_ENABLED: "false" })).toBe(false);
    expect(isMcpOnboardingToolsEnabled({ FEATURE_MCP_ONBOARDING_TOOLS_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpOnboardingToolsEnabled({ FEATURE_MCP_ONBOARDING_TOOLS_ENABLED: "1" })).toBe(false);
    expect(isMcpOnboardingToolsEnabled({ FEATURE_MCP_ONBOARDING_TOOLS_ENABLED: "true" })).toBe(true);
  });
});