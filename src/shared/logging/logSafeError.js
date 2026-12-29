const { isSafeErrorLoggingEnabled } = require("../config/safeErrorLogging");
const { isSafeErrorLoggingCoreEnabled } = require("../config/safeErrorLoggingCore");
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

module.exports = {
  errorDetailForLog,
  errorMessageForLog,
  errorDetailForLogCore,
};