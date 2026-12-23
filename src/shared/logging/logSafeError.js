const { isSafeErrorLoggingEnabled } = require("../config/safeErrorLogging");
const { safeErrorForLog } = require("./safeError");

/** Second argument for `console.error(prefix, err)` call sites. */
function errorDetailForLog(err) {
  return isSafeErrorLoggingEnabled() ? safeErrorForLog(err) : err;
}

/** Second argument when legacy logs only `error.message`. */
function errorMessageForLog(err) {
  return isSafeErrorLoggingEnabled() ? safeErrorForLog(err).message : err.message;
}

module.exports = {
  errorDetailForLog,
  errorMessageForLog,
};