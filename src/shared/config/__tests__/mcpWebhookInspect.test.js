const { isMcpWebhookInspectEnabled } = require("../mcpWebhookInspect");

describe("mcpWebhookInspect flag", () => {
  it("is false unless FEATURE_MCP_WEBHOOK_INSPECT_ENABLED is exactly true", () => {
    expect(isMcpWebhookInspectEnabled({})).toBe(false);
    expect(isMcpWebhookInspectEnabled({ FEATURE_MCP_WEBHOOK_INSPECT_ENABLED: "" })).toBe(false);
    expect(isMcpWebhookInspectEnabled({ FEATURE_MCP_WEBHOOK_INSPECT_ENABLED: "false" })).toBe(false);
    expect(isMcpWebhookInspectEnabled({ FEATURE_MCP_WEBHOOK_INSPECT_ENABLED: "TRUE" })).toBe(false);
    expect(isMcpWebhookInspectEnabled({ FEATURE_MCP_WEBHOOK_INSPECT_ENABLED: "true" })).toBe(true);
  });
});