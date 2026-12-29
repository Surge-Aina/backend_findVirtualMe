const {
  errorDetailForLogExtended,
  errorMessageForLogExtended,
} = require("../logSafeError");
const { safeErrorForLog } = require("../safeError");

const PII_EMAIL = "extended-leak@example.test";
const PII_OBJECT_SNIPPET = "extended-secret-VALUE";

function makeSensitiveError() {
  const err = new Error(
    `User validation failed: email: ${PII_EMAIL}, custom: Cast to string failed for value "{ secret: '${PII_OBJECT_SNIPPET}' }"`
  );
  err.name = "ValidationError";
  err.errors = {
    email: { path: "email", message: `invalid ${PII_EMAIL}` },
  };
  return err;
}

const flagSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_EXTENDED_ENABLED;

describe("safeErrorLoggingExtended logging", () => {
  afterEach(() => {
    if (flagSnapshot === undefined) {
      delete process.env.FEATURE_SAFE_ERROR_LOGGING_EXTENDED_ENABLED;
    } else {
      process.env.FEATURE_SAFE_ERROR_LOGGING_EXTENDED_ENABLED = flagSnapshot;
    }
  });

  it("passes through the raw error when the extended flag is off", () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_EXTENDED_ENABLED;
    const err = makeSensitiveError();
    expect(errorDetailForLogExtended(err)).toBe(err);
    expect(errorMessageForLogExtended(err)).toBe(err.message);
  });

  it("redacts synthetic PII and stack details when the extended flag is on", () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_EXTENDED_ENABLED = "true";
    const err = makeSensitiveError();
    const detail = errorDetailForLogExtended(err);
    const blob = JSON.stringify({ detail, msg: errorMessageForLogExtended(err) });

    expect(blob).not.toContain(PII_EMAIL);
    expect(blob).not.toContain(PII_OBJECT_SNIPPET);
    expect(detail).toEqual(safeErrorForLog(err));
    expect(errorMessageForLogExtended(err)).toBe(detail.message);
  });
});