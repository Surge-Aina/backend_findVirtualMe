const express = require("express");
const request = require("supertest");

jest.mock("../../../shared/middleware/auth", () => (req, _res, next) => {
  req.user = {
    _id: "507f1f77bcf86cd799439011",
    id: "507f1f77bcf86cd799439011",
    email: "owner@example.test",
  };
  next();
});

jest.mock("../../../shared/models/User", () => {
  const actual = jest.requireActual("../../../shared/models/User");
  return {
    ...actual,
    findById: jest.fn(),
  };
});

const User = require("../../../shared/models/User");
const userRoutes = require("../users.routes");

const app = express();
app.use(express.json());
app.use("/api/users", userRoutes);

const PII_EMAIL = "secret@example.test";
const coreFlagSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;

function validationError() {
  return {
    name: "ValidationError",
    message: `User validation failed: email: ${PII_EMAIL}`,
    errors: {
      email: { path: "email", message: `invalid ${PII_EMAIL}` },
    },
  };
}

describe("users safe error logging (core)", () => {
  let errorSpy;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    User.findById.mockReturnValue({
      select: jest.fn().mockRejectedValue(validationError()),
    });
  });

  afterEach(() => {
    errorSpy.mockRestore();
    User.findById.mockReset();
    if (coreFlagSnapshot === undefined) {
      delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    } else {
      process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = coreFlagSnapshot;
    }
  });

  it("flag OFF logs the raw error object", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    const res = await request(app).get("/api/users/me");
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "Error in getMe:");
    expect(logged[1]).toMatchObject({ name: "ValidationError" });
    expect(JSON.stringify(logged[1])).toContain(PII_EMAIL);
  });

  it("flag ON omits PII from the logged detail", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = "true";
    const res = await request(app).get("/api/users/me");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: "Server error" });

    const logged = errorSpy.mock.calls.find((c) => c[0] === "Error in getMe:");
    expect(JSON.stringify(logged[1])).not.toContain(PII_EMAIL);
    expect(logged[1]).toMatchObject({ message: "Validation failed", fields: ["email"] });
  });
});