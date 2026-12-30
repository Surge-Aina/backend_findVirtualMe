const { isMcpAddSectionPrevalidationFixEnabled } = require("../mcpAddSectionPrevalidationFix");

describe("mcpAddSectionPrevalidationFix flag", () => {
  const key = "FEATURE_MCP_ADD_SECTION_PREVALIDATION_FIX_ENABLED";

  afterEach(() => {
    delete process.env[key];
  });

  it("is true only when FEATURE_MCP_ADD_SECTION_PREVALIDATION_FIX_ENABLED is exactly true", () => {
    expect(isMcpAddSectionPrevalidationFixEnabled({})).toBe(false);
    expect(isMcpAddSectionPrevalidationFixEnabled({ [key]: "false" })).toBe(false);
    expect(isMcpAddSectionPrevalidationFixEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isMcpAddSectionPrevalidationFixEnabled({ [key]: "true " })).toBe(false);
    expect(isMcpAddSectionPrevalidationFixEnabled({ [key]: "true" })).toBe(true);
  });
});