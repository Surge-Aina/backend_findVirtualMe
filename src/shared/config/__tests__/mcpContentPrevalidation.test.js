const { isMcpContentPrevalidationEnabled } = require("../mcpContentPrevalidation");

describe("mcpContentPrevalidation flag", () => {
  const key = "FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED";

  afterEach(() => {
    delete process.env[key];
  });

  it("is true only when FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED is exactly true", () => {
    expect(isMcpContentPrevalidationEnabled({})).toBe(false);
    expect(isMcpContentPrevalidationEnabled({ [key]: "false" })).toBe(false);
    expect(isMcpContentPrevalidationEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isMcpContentPrevalidationEnabled({ [key]: "true " })).toBe(false);
    expect(isMcpContentPrevalidationEnabled({ [key]: "true" })).toBe(true);
  });
});
