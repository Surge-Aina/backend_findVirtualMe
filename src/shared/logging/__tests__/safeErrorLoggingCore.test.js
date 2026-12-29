const { errorDetailForLogCore, errorMessageForLogCore } = require("../logSafeError");
const { safeErrorForLog } = require("../safeError");

const PII_EMAIL = "leak@example.test";
const PII_NAME = "Jane Doe PII";
const PII_OBJECT_SNIPPET = "pii-object-VALUE";

function makeValidationError() {
  const err = new Error(
    `User validation failed: email: ${PII_EMAIL}, custom: Cast to string failed for value "{ secret: '${PII_OBJECT_SNIPPET}' }"`
  );
  err.name = "ValidationError";
  err.errors = {
    email: { path: "email", message: `invalid ${PII_EMAIL}` },
    custom: { path: "custom", message: `object ${PII_OBJECT_SNIPPET}` },
  };
  return err;
}

function makeCastError() {
  const err = new Error(`Cast to ObjectId failed for value "${PII_NAME}"`);
  err.name = "CastError";
  err.path = "_id";
  err.kind = "ObjectId";
  err.value = PII_NAME;
  return err;
}

const coreFlagSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;

describe("safeErrorLoggingCore logging", () => {
  afterEach(() => {
    if (coreFlagSnapshot === undefined) {
      delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    } else {
      process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = coreFlagSnapshot;
    }
  });

  it("returns the raw error when the core flag is off", () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    const err = makeCastError();
    expect(errorDetailForLogCore(err)).toBe(err);
    expect(errorMessageForLogCore(err)).toBe(err.message);
  });

  it("preserves err?.message || err fallback when the core flag is off", () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    expect(errorMessageForLogCore({ message: "oops" })).toBe("oops");
    expect(errorMessageForLogCore("plain")).toBe("plain");
  });

  it("redacts validation and cast errors when the core flag is on", () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = "true";
    const validation = errorDetailForLogCore(makeValidationError());
    const cast = errorDetailForLogCore(makeCastError());
    const blob = JSON.stringify({ validation, cast });

    expect(blob).not.toContain(PII_EMAIL);
    expect(blob).not.toContain(PII_OBJECT_SNIPPET);
    expect(blob).not.toContain(PII_NAME);
    expect(validation).toEqual(safeErrorForLog(makeValidationError()));
    expect(cast.path).toBe("_id");
    expect(cast.kind).toBe("ObjectId");
    expect(errorMessageForLogCore(makeCastError())).toBe("Cast failed");
    expect(errorMessageForLogCore(makeValidationError())).toBe("Validation failed");
  });
});