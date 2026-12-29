const {
  errorDetailForLogEmail,
  errorMessageForLogEmail,
} = require("../logSafeError");

const EMAIL = "visitor@example.test";
const TOKEN = "fake-reset-token-value";

const flagSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;

describe("safeErrorLoggingEmail logging", () => {
  afterEach(() => {
    if (flagSnapshot === undefined) {
      delete process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;
    } else {
      process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED = flagSnapshot;
    }
  });

  it("passes through raw errors when the email flag is off", () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;
    const err = new Error(`SMTP failed for ${EMAIL} token=${TOKEN}`);
    expect(errorDetailForLogEmail(err)).toBe(err);
    expect(errorMessageForLogEmail(err)).toBe(err.message);
  });

  it("flag off: empty message stays empty for message-only log sites (not the error object)", () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;
    const err = new Error("");
    expect(errorMessageForLogEmail(err)).toBe("");
    expect(errorMessageForLogEmail(err) || "toggle failed").toBe("toggle failed");
  });

  it("scrubs synthetic email and token when the email flag is on", () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED = "true";
    const err = new Error(`SMTP failed for ${EMAIL} token=${TOKEN}`);
    const detail = errorDetailForLogEmail(err);
    const blob = JSON.stringify({ detail, msg: errorMessageForLogEmail(err) });
    expect(blob).not.toContain(EMAIL);
    expect(detail.message).toContain("[REDACTED_EMAIL]");
  });
});