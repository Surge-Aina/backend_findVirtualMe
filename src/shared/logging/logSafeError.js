const { isMcpSafeResponsesEnabled } = require("../config/mcpSafeResponses");
const { isSafeErrorLoggingEnabled } = require("../config/safeErrorLogging");
const { isSafeErrorLoggingCoreEnabled } = require("../config/safeErrorLoggingCore");
const {
  isSafeErrorLoggingExtendedEnabled,
} = require("../config/safeErrorLoggingExtended");
const { safeErrorForLog } = require("./safeError");

/** Second argument for `console.error(prefix, err)` call sites. */
function errorDetailForLog(err) {
  return isSafeErrorLoggingEnabled() ? safeErrorForLog(err) : err;
}

/** Second argument when legacy logs only `error.message`. */
function errorMessageForLog(err) {
  return isSafeErrorLoggingEnabled() ? safeErrorForLog(err).message : err.message;
}

/** Portfolio / users controllers (FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED). */
function errorDetailForLogCore(err) {
  return isSafeErrorLoggingCoreEnabled() ? safeErrorForLog(err) : err;
}

/** Legacy `console.error(prefix, err?.message || err)` call sites under the core flag. */
function errorMessageForLogCore(err) {
  if (!isSafeErrorLoggingCoreEnabled()) {
    return err?.message || err;
  }
  return safeErrorForLog(err).message;
}

/** Healthcare, account-teams, edit-log, project-manager, datascience contact (extended flag). */
function errorDetailForLogExtended(err) {
  return isSafeErrorLoggingExtendedEnabled() ? safeErrorForLog(err) : err;
}

function errorMessageForLogExtended(err) {
  if (!isSafeErrorLoggingExtendedEnabled()) {
    return err?.message || err;
  }
  return safeErrorForLog(err).message;
}

/** Unexpected MCP tool errors when FEATURE_MCP_SAFE_RESPONSES_ENABLED is on. */
function logMcpUnexpectedError(err) {
  if (!isMcpSafeResponsesEnabled()) return;
  console.error("mcp_unexpected_error", safeErrorForLog(err));
}

module.exports = {
  errorDetailForLog,
  errorMessageForLog,
  errorDetailForLogCore,
  errorMessageForLogCore,
  errorDetailForLogExtended,
  errorMessageForLogExtended,
  logMcpUnexpectedError,
};