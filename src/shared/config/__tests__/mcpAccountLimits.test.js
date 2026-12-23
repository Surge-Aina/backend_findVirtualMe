const { isMcpAccountLimitsEnabled } = require("../mcpAccountLimits");

describe("mcpAccountLimits flag", () => {
  it("is false unless FEATURE_MCP_ACCOUNT_LIMITS_ENABLED is exactly true", () => {
    expect(isMcpAccountLimitsEnabled({ FEATURE_MCP_ACCOUNT_LIMITS_ENABLED: "" })).toBe(false);
    expect(isMcpAccountLimitsEnabled({})).toBe(false);
    expect(isMcpAccountLimitsEnabled({ FEATURE_MCP_ACCOUNT_LIMITS_ENABLED: "false" })).toBe(false);
    expect(isMcpAccountLimitsEnabled({ FEATURE_MCP_ACCOUNT_LIMITS_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpAccountLimitsEnabled({ FEATURE_MCP_ACCOUNT_LIMITS_ENABLED: "1" })).toBe(false);
    expect(isMcpAccountLimitsEnabled({ FEATURE_MCP_ACCOUNT_LIMITS_ENABLED: "true" })).toBe(true);
  });
});