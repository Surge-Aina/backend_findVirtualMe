const { isMcpSafeResponsesEnabled } = require("../mcpSafeResponses");

describe("mcpSafeResponses config", () => {
  const key = "FEATURE_MCP_SAFE_RESPONSES_ENABLED";

  afterEach(() => {
    delete process.env[key];
  });

  it("is off unless env is exactly true", () => {
    expect(isMcpSafeResponsesEnabled({})).toBe(false);
    expect(isMcpSafeResponsesEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isMcpSafeResponsesEnabled({ [key]: "true" })).toBe(true);
  });
});