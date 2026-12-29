const { isMcpSafeResponsesEnabled } = require("../../shared/config/mcpSafeResponses");
const {
  scrubPublicSectionData,
  isSensitivePublicDataKey,
} = require("../../shared/publicDataScrub");
const { redactMessage } = require("../../shared/logging/safeError");
const { logMcpUnexpectedError } = require("../../shared/logging/logSafeError");

function scrubMcpSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    return snapshot;
  }
  const out = { ...snapshot };
  if (Array.isArray(out.sections)) {
    out.sections = out.sections.map((section) => {
      if (!section || typeof section !== "object" || Array.isArray(section)) {
        return section;
      }
      const next = { ...section };
      if (next.data !== undefined) {
        next.data = scrubPublicSectionData(next.data);
      }
      return next;
    });
  }
  return out;
}

function scrubMcpVersionPayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }
  const out = { ...data };
  if (out.snapshot !== undefined) {
    out.snapshot = scrubMcpSnapshot(out.snapshot);
  }
  return out;
}

function diffPathIsSensitive(path) {
  if (typeof path !== "string" || !path) return false;
  return path.split(".").some((segment) => isSensitivePublicDataKey(segment));
}

function scrubMcpDiffPayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return data;
  }
  const out = { ...data };
  if (Array.isArray(out.changes)) {
    out.changes = out.changes
      .filter((change) => change && !diffPathIsSensitive(change.path))
      .map((change) => {
        const next = { ...change };
        if ("before" in next) {
          next.before = scrubPublicSectionData(next.before);
        }
        if ("after" in next) {
          next.after = scrubPublicSectionData(next.after);
        }
        return next;
      });
  }
  return out;
}

/** Application/MCP tool error codes safe to expose when FEATURE_MCP_SAFE_RESPONSES_ENABLED is on. */
const KNOWN_MCP_APPLICATION_ERROR_CODES = new Set([
  "invalid_cursor",
  "invalid_limit",
  "validation_error",
  "not_found",
  "conflict",
  "forbidden",
  "insufficient_scope",
  "invalid_api_key",
  "DRAFTS_REQUIRED",
  "PLAN_LIMIT",
  "plan_limit",
  "method_not_allowed",
]);

function isKnownMcpApplicationErrorCode(code) {
  return KNOWN_MCP_APPLICATION_ERROR_CODES.has(String(code));
}

function legacyToolErrorPayload(err) {
  const code = err.code || "internal_error";
  const message = err.message || "Request failed";
  const payload = { code, message };
  if (err.details && typeof err.details === "object") payload.details = err.details;
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

function isUnexpectedMcpToolError(err) {
  if (err === undefined || err === null || typeof err !== "object") {
    return true;
  }

  const status = Number(err.status);
  if (Number.isFinite(status) && status >= 500) {
    return true;
  }

  const codeRaw = err.code;
  if (codeRaw === undefined || codeRaw === null || codeRaw === "") {
    return true;
  }
  if (typeof codeRaw === "number") {
    return true;
  }

  const code = String(codeRaw);
  if (code === "internal_error") {
    return true;
  }
  if (isKnownMcpApplicationErrorCode(code)) {
    return false;
  }

  return true;
}

function isPreservedClientMcpError(err) {
  return !isUnexpectedMcpToolError(err);
}

function mcpToolErrorPayload(err) {
  if (!isMcpSafeResponsesEnabled()) {
    return legacyToolErrorPayload(err);
  }

  if (!isPreservedClientMcpError(err)) {
    logMcpUnexpectedError(err);
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({ code: "internal_error", message: "internal_error" }),
        },
      ],
    };
  }

  const code = String(err.code);
  const message = redactMessage(err.message || "Request failed");
  const payload = { code, message };
  if (err.details && typeof err.details === "object") {
    payload.details = scrubPublicSectionData(err.details);
  }
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

module.exports = {
  scrubMcpVersionPayload,
  scrubMcpDiffPayload,
  mcpToolErrorPayload,
  isPreservedClientMcpError,
  isUnexpectedMcpToolError,
  diffPathIsSensitive,
};