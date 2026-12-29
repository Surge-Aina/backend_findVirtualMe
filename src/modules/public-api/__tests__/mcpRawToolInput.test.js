const {
  validateMcpToolCallRawInput,
  normalizeJsonRpcMessages,
} = require("../mcpRawToolInput");

describe("mcpRawToolInput", () => {
  it("validates each JSON-RPC batch element", () => {
    const fields = JSON.parse('{"name":"B","__proto__":{"polluted":true}}');
    const body = [
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "update_site_section", arguments: { fields } },
      },
    ];
    expect(normalizeJsonRpcMessages(body)).toHaveLength(2);
    const result = validateMcpToolCallRawInput(body);
    expect(result).not.toBeNull();
    expect(result.batch).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].payload.message).toMatch(/Invalid field key/);
    expect(JSON.stringify(result.errors[0].payload)).not.toContain("polluted");
  });

  it("skips update_site_content content scan when prevalidation flag is off", () => {
    delete process.env.FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED;
    const content = JSON.parse('{"about":"ok","__proto__":{"polluted":true}}');
    const body = {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "update_site_content", arguments: { siteId: "s1", content } },
    };
    expect(validateMcpToolCallRawInput(body)).toBeNull();
  });

  it("validates update_site_content content when prevalidation flag is on", () => {
    process.env.FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED = "true";
    const content = JSON.parse('{"about":"ok","__proto__":{"polluted":true}}');
    const body = {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "update_site_content", arguments: { siteId: "s1", content } },
    };
    const result = validateMcpToolCallRawInput(body);
    expect(result.errors[0].payload.code).toBe("validation_error");
    delete process.env.FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED;
  });

  it("validates update_site_theme colors in batch", () => {
    const colors = JSON.parse('{"accent":"#3366ff","__proto__":{"x":1}}');
    const body = {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "update_site_theme", arguments: { siteId: "s1", colors } },
    };
    const result = validateMcpToolCallRawInput(body);
    expect(result.batch).toBe(false);
    expect(result.errors[0].payload.code).toBe("validation_error");
  });
});