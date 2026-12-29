const { assertNoForbiddenKeysDeep, SectionDataValidationError } = require("../portfolios/sectionDataAllowlist");

const RAW_FIELD_CHECKS = {
  update_site_section(args) {
    if (args?.fields != null) {
      assertNoForbiddenKeysDeep(args.fields);
    }
  },
  update_site_theme(args) {
    if (args?.colors != null) {
      assertNoForbiddenKeysDeep(args.colors);
    }
  },
};

/**
 * Validate tool arguments from the JSON-RPC body before the MCP SDK / Zod parses them
 * (Zod record schemas drop `__proto__` and would skip service-layer checks).
 */
function validateMcpToolCallRawInput(body) {
  if (body?.method !== "tools/call") return null;
  const name = body.params?.name;
  const args = body.params?.arguments;
  const check = RAW_FIELD_CHECKS[name];
  if (!check || args == null) return null;
  try {
    check(args);
  } catch (err) {
    const message =
      err instanceof SectionDataValidationError || err?.name === "PortfolioValidationError"
        ? err.message || "Invalid field key"
        : "Invalid field key";
    const payload = { code: "validation_error", message };
    if (err?.details && typeof err.details === "object") {
      payload.details = err.details;
    }
    return payload;
  }
  return null;
}

function mcpJsonRpcToolErrorResponse(body, payload) {
  return {
    jsonrpc: "2.0",
    id: body?.id ?? null,
    result: {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(payload) }],
    },
  };
}

module.exports = {
  validateMcpToolCallRawInput,
  mcpJsonRpcToolErrorResponse,
};