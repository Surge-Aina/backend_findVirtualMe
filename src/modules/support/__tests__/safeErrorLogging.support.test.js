const express = require("express");
const request = require("supertest");

jest.mock("../../../shared/models/supportForm/SupportForm", () => {
  return jest.fn().mockImplementation(function SupportFormMock(payload) {
    Object.assign(this, payload);
    this.save = jest.fn();
    this._id = "507f1f77bcf86cd799439011";
  });
});

const SupportForm = require("../../../shared/models/supportForm/SupportForm");
const supportRoutes = require("../support.routes");

const app = express();
app.use(express.json());
app.use("/api/support", supportRoutes);

const PII_NAME_OBJECT = "pii-name-VALUE";

function supportNameCastError() {
  const err = new Error(
    `SupportForm validation failed: name: Cast to string failed for value "{ a: '${PII_NAME_OBJECT}' }" (type Object) at path "name"`
  );
  err.name = "ValidationError";
  err.errors = {
    name: {
      path: "name",
      message: `Cast to string failed for value "{ a: '${PII_NAME_OBJECT}' }"`,
      value: { a: PII_NAME_OBJECT },
    },
  };
  return err;
}

const envSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED;

describe("support safe error logging", () => {
  let errorSpy;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    SupportForm.mockClear();
  });

  afterEach(() => {
    errorSpy.mockRestore();
    if (envSnapshot === undefined) delete process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED;
    else process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED = envSnapshot;
  });

  it("flag OFF logs only the static failure string", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED;
    SupportForm.mockImplementationOnce(function SupportFormMock() {
      this.save = jest.fn().mockRejectedValue(supportNameCastError());
    });

    const res = await request(app).post("/api/support").send({
      name: { a: PII_NAME_OBJECT },
      email: "guest@example.test",
      requestType: "Bug",
      message: "Help",
    });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Failed to create support form" });
    expect(errorSpy).toHaveBeenCalledWith("Failed to create support form");
    expect(errorSpy.mock.calls[0]).toHaveLength(1);
  });

  it("flag ON redacts object name value from console.error output", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED = "true";
    SupportForm.mockImplementationOnce(function SupportFormMock() {
      this.save = jest.fn().mockRejectedValue(supportNameCastError());
    });

    const res = await request(app).post("/api/support").send({
      name: { a: PII_NAME_OBJECT },
      email: "guest@example.test",
      requestType: "Bug",
      message: "Help",
    });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Failed to create support form" });

    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to create support form",
      expect.objectContaining({
        name: "ValidationError",
        message: "Validation failed",
        fields: ["name"],
      })
    );
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(PII_NAME_OBJECT);
    expect(logged).not.toContain("pii-name");
    expect(logged).not.toContain("Cast to string failed");
  });
});