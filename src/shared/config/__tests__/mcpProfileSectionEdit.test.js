const { isMcpProfileSectionEditEnabled } = require("../mcpProfileSectionEdit");

describe("mcpProfileSectionEdit flag", () => {
  const key = "FEATURE_MCP_PROFILE_SECTION_EDIT_ENABLED";

  it("is true only when FEATURE_MCP_PROFILE_SECTION_EDIT_ENABLED is exactly true", () => {
    expect(isMcpProfileSectionEditEnabled({ [key]: "" })).toBe(false);
    expect(isMcpProfileSectionEditEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isMcpProfileSectionEditEnabled({ [key]: "true " })).toBe(false);
    expect(isMcpProfileSectionEditEnabled({ [key]: "true" })).toBe(true);
  });
});