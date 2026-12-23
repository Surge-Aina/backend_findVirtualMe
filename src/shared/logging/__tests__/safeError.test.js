const { safeErrorForLog, redactMessage } = require("../safeError");

const PII_OBJECT = "{ secret: 'pii-object-VALUE' }";
const PII_NAME = "Jane Doe PII";
const PII_EMAIL_NO_AT = "not-an-email-pii.person";
const PII_ENUM = "invalid-enum-pii";

function mongooseValidationMessage(field, snippet) {
  return `document validation failed: ${field}: ${snippet}`;
}

function makeValidationError(overrides = {}) {
  const err = new Error(
    mongooseValidationMessage(
      "email",
      `Cast to string failed for value "${PII_OBJECT}" (type Object) at path "email"`
    )
  );
  err.name = "ValidationError";
  err.errors = {
    email: {
      path: "email",
      message: `Cast to string failed for value "${PII_OBJECT}"`,
      value: { secret: "pii-object-VALUE" },
    },
    status: {
      path: "status",
      message: `\`${PII_ENUM}\` is not a valid enum value`,
      value: PII_ENUM,
    },
    age: {
      path: "age",
      message: `Cast to Number failed for value "not-a-number-pii"`,
      value: "not-a-number-pii",
    },
    ownerId: {
      path: "ownerId",
      message: `Cast to ObjectId failed for value "${PII_NAME}"`,
      value: PII_NAME,
    },
    contactEmail: {
      path: "contactEmail",
      message: "invalid email",
      value: PII_EMAIL_NO_AT,
    },
  };
  return Object.assign(err, overrides);
}

function makeCastError() {
  const err = new Error(`Cast to ObjectId failed for value "${PII_NAME}" (type string) at path "_id"`);
  err.name = "CastError";
  err.path = "_id";
  err.kind = "ObjectId";
  err.value = PII_NAME;
  return err;
}

function assertNoPii(serialized, forbidden) {
  for (const needle of forbidden) {
    expect(serialized).not.toContain(needle);
  }
}

describe("safeErrorForLog", () => {
  it("handles standard Error with redacted generic messages", () => {
    const err = new Error(`Cast failed for value "${PII_NAME}" at path "x"`);
    err.code = "boom";
    err.status = 500;
    const logged = safeErrorForLog(err);
    expect(logged.code).toBe("boom");
    assertNoPii(JSON.stringify(logged), [PII_NAME]);
    expect(logged.message).toContain("[REDACTED]");
  });

  it("masks email and phone in generic messages", () => {
    const masked = redactMessage("Reach lead@example.test or +1-555-123-4567 today");
    expect(masked).toContain("[REDACTED_EMAIL]");
    expect(masked).toContain("[REDACTED_PHONE]");
    expect(masked).not.toContain("lead@example.test");
    expect(masked).not.toContain("555");
  });

  it("never leaks submitted values from ValidationError messages", () => {
    const logged = safeErrorForLog(makeValidationError());
    expect(logged).toEqual({
      name: "ValidationError",
      message: "Validation failed",
      fields: ["age", "contactEmail", "email", "ownerId", "status"],
    });
    const serialized = JSON.stringify(logged);
    assertNoPii(serialized, [
      PII_OBJECT,
      "pii-object-VALUE",
      PII_NAME,
      PII_EMAIL_NO_AT,
      PII_ENUM,
      "not-a-number-pii",
      '"value"',
    ]);
  });

  it("uses synthetic message for CastError and preserves path/kind only", () => {
    const logged = safeErrorForLog(makeCastError());
    expect(logged).toEqual({
      name: "CastError",
      message: "Cast failed",
      path: "_id",
      kind: "ObjectId",
    });
    assertNoPii(JSON.stringify(logged), [PII_NAME]);
  });

  it("handles null and primitives", () => {
    expect(safeErrorForLog(null)).toEqual({ message: "unknown_error" });
    expect(safeErrorForLog("plain failure")).toEqual({ message: "plain failure" });
  });
});