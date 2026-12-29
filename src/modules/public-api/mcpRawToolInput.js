const { assertNoForbiddenKeysDeep, SectionDataValidationError } = require("../portfolios/sectionDataAllowlist");
const { isMcpBusinessSectionEditEnabled } = require("../../shared/config/mcpBusinessSectionEdit");
const { isMcpMediaSectionEditEnabled } = require("../../shared/config/mcpMediaSectionEdit");
const { isMcpSiteDesignSettingsEnabled } = require("../../shared/config/mcpSiteDesignSettings");
const { isMcpContentPrevalidationEnabled } = require("../../shared/config/mcpContentPrevalidation");
const { isMcpProfileSectionEditEnabled } = require("../../shared/config/mcpProfileSectionEdit");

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
  update_site_business_section(args) {
    if (args?.fields != null) {
      assertNoForbiddenKeysDeep(args.fields);
    }
  },
  update_site_media_section(args) {
    if (args?.fields != null) {
      assertNoForbiddenKeysDeep(args.fields);
    }
  },
  update_site_profile_section(args) {
    if (args?.fields != null) {
      assertNoForbiddenKeysDeep(args.fields);
    }
  },
  add_site_profile_section(args) {
    if (args?.fields != null) {
      assertNoForbiddenKeysDeep(args.fields);
    }
  },
  update_site_design(args) {
    if (args?.navBrand != null) {
      assertNoForbiddenKeysDeep(args.navBrand);
    }
  },
  update_site_content(args) {
    if (args?.content != null) {
      assertNoForbiddenKeysDeep(args.content);
    }
  },
};

function rawFieldCheckForTool(name) {
  if (name === "update_site_business_section" && !isMcpBusinessSectionEditEnabled()) {
    return null;
  }
  if (name === "update_site_media_section" && !isMcpMediaSectionEditEnabled()) {
    return null;
  }
  if (
    (name === "update_site_profile_section" || name === "add_site_profile_section") &&
    !isMcpProfileSectionEditEnabled()
  ) {
    return null;
  }
  if (name === "update_site_design" && !isMcpSiteDesignSettingsEnabled()) {
    return null;
  }
  if (name === "update_site_content" && !isMcpContentPrevalidationEnabled()) {
    return null;
  }
  return RAW_FIELD_CHECKS[name] || null;
}

function normalizeJsonRpcMessages(body) {
  if (Array.isArray(body)) {
    return body.filter((entry) => entry && typeof entry === "object");
  }
  if (body && typeof body === "object") {
    return [body];
  }
  return [];
}

function validationErrorPayload(err) {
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

function validateJsonRpcMessageRawInput(message) {
  if (message?.method !== "tools/call") return null;
  const name = message.params?.name;
  const args = message.params?.arguments;
  const check = rawFieldCheckForTool(name);
  if (!check || args == null) return null;
  try {
    check(args);
  } catch (err) {
    return validationErrorPayload(err);
  }
  return null;
}

/**
 * Validate tool arguments from the JSON-RPC body before the MCP SDK / Zod parses them
 * (Zod record schemas drop `__proto__` and would skip service-layer checks).
 * Supports single objects and JSON-RPC batch arrays.
 */
function validateMcpToolCallRawInput(body) {
  const messages = normalizeJsonRpcMessages(body);
  const errors = [];
  for (const message of messages) {
    const payload = validateJsonRpcMessageRawInput(message);
    if (payload) {
      errors.push({ message, payload });
    }
  }
  if (errors.length === 0) return null;
  return {
    batch: Array.isArray(body),
    errors,
  };
}

function mcpJsonRpcToolErrorResponse(message, payload) {
  return {
    jsonrpc: "2.0",
    id: message?.id ?? null,
    result: {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(payload) }],
    },
  };
}

/**
 * JSON-RPC error response(s) when raw validation fails. Does not invoke the MCP transport.
 */
function mcpJsonRpcRawInputErrorResponse(body, validationResult) {
  const { errors, batch } = validationResult;
  if (!batch) {
    return mcpJsonRpcToolErrorResponse(errors[0].message, errors[0].payload);
  }

  const messages = normalizeJsonRpcMessages(body);
  const errorByMessage = new Map(errors.map((entry) => [entry.message, entry.payload]));

  return messages
    .filter((message) => message.id !== undefined && message.id !== null)
    .map((message) => {
      const payload =
        errorByMessage.get(message) || {
          code: "validation_error",
          message: "Invalid field key",
        };
      return mcpJsonRpcToolErrorResponse(message, payload);
    });
}

module.exports = {
  validateMcpToolCallRawInput,
  mcpJsonRpcToolErrorResponse,
  mcpJsonRpcRawInputErrorResponse,
  normalizeJsonRpcMessages,
};