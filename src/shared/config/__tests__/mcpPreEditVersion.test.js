const { isMcpPreEditVersionEnabled } = require("../mcpPreEditVersion");

describe("mcpPreEditVersion flag", () => {
  const key = "FEATURE_MCP_PRE_EDIT_VERSION_ENABLED";
  const saved = process.env[key];

  afterEach(() => {
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  });

  it("is true only when FEATURE_MCP_PRE_EDIT_VERSION_ENABLED is exactly true", () => {
    delete process.env[key];
    expect(isMcpPreEditVersionEnabled()).toBe(false);
    process.env[key] = "false";
    expect(isMcpPreEditVersionEnabled()).toBe(false);
    process.env[key] = "TRUE";
    expect(isMcpPreEditVersionEnabled()).toBe(false);
    process.env[key] = "true";
    expect(isMcpPreEditVersionEnabled()).toBe(true);
  });
});