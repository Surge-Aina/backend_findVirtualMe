const { safeErrorForLog, redactMessage } = require("../safeError");

function makeValidationError() {
  const err = new Error("email lead@example.test phone +1-555-123-4567 invalid");
  err.name = "ValidationError";
  err.errors = {
    email: { path: "email", message: "bad", value: "lead@example.test" },
    phone: { path: "phone", message: "bad", value: "+15551234567" },
  };
  return err;
}

function makeCastError() {
  const err = new Error("Cast failed");
  err.name = "CastError";
  err.path = "email";
  err.kind = "string";
  err.value = "lead@example.test";
  return err;
}

describe("safeErrorForLog", () => {
  it("handles standard Error", () => {
    const err = new Error("something broke");
    err.code = "boom";
    err.status = 500;
    expect(safeErrorForLog(err)).toEqual({
      name: "Error",
      code: "boom",
      status: 500,
      message: "something broke",
    });
  });

  it("masks email and phone in message", () => {
    const masked = redactMessage("Reach lead@example.test or +1-555-123-4567 today");
    expect(masked).toContain("[REDACTED_EMAIL]");
    expect(masked).toContain("[REDACTED_PHONE]");
    expect(masked).not.toContain("lead@example.test");
    expect(masked).not.toContain("555");
  });

  it("includes ValidationError field paths only", () => {
    const logged = safeErrorForLog(makeValidationError());
    expect(logged.fields).toEqual(["email", "phone"]);
    const serialized = JSON.stringify(logged);
    expect(serialized).not.toContain("lead@example.test");
    expect(serialized).not.toContain("555");
    expect(serialized).not.toContain('"value"');
    expect(logged.message).toContain("[REDACTED_EMAIL]");
    expect(logged.message).toContain("[REDACTED_PHONE]");
  });

  it("includes CastError path and kind without value", () => {
    const logged = safeErrorForLog(makeCastError());
    expect(logged).toMatchObject({
      name: "CastError",
      path: "email",
      kind: "string",
    });
    expect(JSON.stringify(logged)).not.toContain("lead@example.test");
    expect(logged.value).toBeUndefined();
  });

  it("handles null and primitives", () => {
    expect(safeErrorForLog(null)).toEqual({ message: "unknown_error" });
    expect(safeErrorForLog("plain failure")).toEqual({ message: "plain failure" });
  });
});