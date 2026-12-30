const { isMcpSafeResponsesEnabled } = require("../config/mcpSafeResponses");
const { isSafeErrorLoggingEnabled } = require("../config/safeErrorLogging");
const { isSafeErrorLoggingCoreEnabled } = require("../config/safeErrorLoggingCore");
const {
  isSafeErrorLoggingExtendedEnabled,
} = require("../config/safeErrorLoggingExtended");
const { isSafeErrorLoggingEmailEnabled } = require("../config/safeErrorLoggingEmail");
const { isOnboardingPrivacyHardeningEnabled } = require("../config/onboardingPrivacyHardening");
const { isPasswordResetHardeningEnabled } = require("../config/passwordResetHardening");
const { safeErrorForLog } = require("./safeError");

/** Always returns a scrubbed error object for console logging (no feature flag). */
function errorDetailForLogUnconditional(err) {
  return safeErrorForLog(err);
}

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

/** Domain onboarding routes when FEATURE_ONBOARDING_PRIVACY_HARDENING_ENABLED is on. */
function errorDetailForLogOnboarding(err) {
  return isOnboardingPrivacyHardeningEnabled() ? safeErrorForLog(err) : err;
}

function errorMessageForLogOnboarding(err) {
  if (!isOnboardingPrivacyHardeningEnabled()) {
    return err?.message;
  }
  return safeErrorForLog(err).message;
}

/** Onboarding addUser when FEATURE_ONBOARDING_ACCOUNT_VALIDATION_ENABLED is on (always scrubbed). */
function errorDetailForLogOnboardingAccount(err) {
  const safe = errorDetailForLogUnconditional(err);
  if (typeof safe.message === "string") {
    safe.message = safe.message.replace(/token=\S+/gi, "token=[REDACTED]");
  }
  return safe;
}

/** Auth username-login paths when FEATURE_AUTH_USERNAME_LOGIN_ENABLED is on (always scrubbed). */
function errorDetailForLogAuthUsernameLogin(err) {
  const safe = errorDetailForLogUnconditional(err);
  if (typeof safe.message === "string") {
    safe.message = safe.message.replace(/token=\S+/gi, "token=[REDACTED]");
  }
  return safe;
}

function scrubPasswordResetSecrets(text) {
  return String(text)
    .replace(/token=\S+/gi, "token=[REDACTED]")
    .replace(/\/reset-password\/[0-9a-f]+/gi, "/reset-password/[REDACTED]");
}

function passwordResetLogDetail(err) {
  const base = isSafeErrorLoggingEmailEnabled() ? safeErrorForLog(err) : err;
  if (!isPasswordResetHardeningEnabled()) {
    return base;
  }
  if (base === err) {
    const safe = safeErrorForLog(err);
    if (typeof safe.message === "string") {
      safe.message = scrubPasswordResetSecrets(safe.message);
    }
    return safe;
  }
  if (typeof base.message === "string") {
    base.message = scrubPasswordResetSecrets(base.message);
  }
  return base;
}

/** Email delivery, public-portfolio, password-reset log sites. */
function errorDetailForLogEmail(err) {
  return isSafeErrorLoggingEmailEnabled() ? safeErrorForLog(err) : err;
}

/** Password-reset call sites when FEATURE_PASSWORD_RESET_HARDENING_ENABLED is on. */
function errorDetailForLogPasswordReset(err) {
  return passwordResetLogDetail(err);
}

/** Matches legacy `error.message` and `error.message || fallback` log sites when flag is off. */
function errorMessageForLogEmail(err) {
  if (!isSafeErrorLoggingEmailEnabled()) {
    return err?.message;
  }
  return safeErrorForLog(err).message;
}

function errorMessageForLogPasswordReset(err) {
  const detail = passwordResetLogDetail(err);
  if (detail === err) {
    return err?.message;
  }
  return detail.message;
}

module.exports = {
  errorDetailForLogUnconditional,
  errorDetailForLog,
  errorMessageForLog,
  errorDetailForLogCore,
  errorMessageForLogCore,
  errorDetailForLogExtended,
  errorMessageForLogExtended,
  logMcpUnexpectedError,
  errorDetailForLogOnboarding,
  errorMessageForLogOnboarding,
  errorDetailForLogOnboardingAccount,
  errorDetailForLogEmail,
  errorMessageForLogEmail,
  errorDetailForLogPasswordReset,
  errorMessageForLogPasswordReset,
  errorDetailForLogAuthUsernameLogin,
};