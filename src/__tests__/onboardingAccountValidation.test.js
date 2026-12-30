const express = require("express");
const request = require("supertest");
const bcrypt = require("bcrypt");
const User = require("../shared/models/User");
const { isOnboardingAccountValidationEnabled } = require("../shared/config/onboardingAccountValidation");
const userRoutes = require("../modules/users/users.routes");

const FLAG = "FEATURE_ONBOARDING_ACCOUNT_VALIDATION_ENABLED";
const VALID_PASSWORD = "Synthetic1!";

const app = express();
app.use(express.json());
app.use("/api/users", userRoutes);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function validPayload(overrides = {}) {
  const id = nonce();
  return {
    data: {
      userInfo: {
        firstName: "Ada",
        lastName: "Lovelace",
        email: `onboard_${id}@example.test`,
        password: VALID_PASSWORD,
        username: `onboard_${id}`,
        phone: "555-0100",
        location: "Austin, TX",
        ...overrides.userInfo,
      },
      goal: "job",
      industry: "tech",
      experience: "mid",
      skills: ["javascript"],
      ...overrides.data,
    },
  };
}

describe("onboarding account validation", () => {
  let savedFlag;

  beforeEach(() => {
    savedFlag = process.env[FLAG];
  });

  afterEach(async () => {
    await User.deleteMany({ email: /@example\.test$/ });
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
    jest.restoreAllMocks();
  });

  it("flag is true only when FEATURE_ONBOARDING_ACCOUNT_VALIDATION_ENABLED is exactly true", () => {
    expect(isOnboardingAccountValidationEnabled({})).toBe(false);
    expect(isOnboardingAccountValidationEnabled({ [FLAG]: "FALSE" })).toBe(false);
    expect(isOnboardingAccountValidationEnabled({ [FLAG]: "true" })).toBe(true);
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("rejects non-string userInfo fields before creating a user", async () => {
      const before = await User.countDocuments({});
      const res = await request(app)
        .post("/api/users")
        .send(validPayload({ data: { userInfo: { email: [] } } }));

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_error");
      expect(await User.countDocuments({})).toBe(before);
    });

    it("rejects weak passwords and invalid email shapes", async () => {
      const weak = await request(app)
        .post("/api/users")
        .send(
          validPayload({
            userInfo: { password: "short" },
          }),
        );
      expect(weak.status).toBe(400);
      expect(weak.body.error).toBe("validation_error");

      const badEmail = await request(app)
        .post("/api/users")
        .send(
          validPayload({
            userInfo: { email: "not-an-email" },
          }),
        );
      expect(badEmail.status).toBe(400);
      expect(badEmail.body.message).toBe("Invalid email address");
    });

    it("requires business fields when goal is grow-business", async () => {
      const res = await request(app)
        .post("/api/users")
        .send(
          validPayload({
            data: { goal: "grow-business" },
            userInfo: {
              businessName: "  ",
              phone: "  ",
              location: "  ",
            },
          }),
        );

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_error");
      expect(res.body.message).toBe("Business name is required");
    });

    it("creates a user for a valid payload", async () => {
      const body = validPayload();
      const res = await request(app).post("/api/users").send(body);

      expect(res.status).toBe(201);
      expect(res.body.user.email).toBe(body.data.userInfo.email.toLowerCase());
      const stored = await User.findOne({ email: body.data.userInfo.email.toLowerCase() });
      expect(stored).toBeTruthy();
      const matches = await bcrypt.compare(VALID_PASSWORD, stored.password);
      expect(matches).toBe(true);
    });

    it("returns conflict when email or username already exists", async () => {
      const payload = validPayload();
      await request(app).post("/api/users").send(payload);

      const dupEmail = await request(app)
        .post("/api/users")
        .send(
          validPayload({
            userInfo: { email: payload.data.userInfo.email },
          }),
        );
      expect(dupEmail.status).toBe(409);
      expect(dupEmail.body.error).toBe("conflict");

      const id = nonce();
      const dupUsername = await request(app)
        .post("/api/users")
        .send(
          validPayload({
            userInfo: {
              username: payload.data.userInfo.username,
              email: `other_${id}@example.test`,
            },
          }),
        );
      expect(dupUsername.status).toBe(409);
      expect(dupUsername.body.error).toBe("conflict");
      expect(dupUsername.body.message).toMatch(/already in use/);
    });

    it("scrubs addUser errors in logs when core safe logging is off", async () => {
      const savedCore = process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
      delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
      const spy = jest.spyOn(console, "error").mockImplementation(() => {});
      const sensitive = new Error("add_user blew up token=abc123 for leak@example.test");
      jest.spyOn(User.prototype, "save").mockRejectedValueOnce(sensitive);

      const res = await request(app).post("/api/users").send(validPayload());

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: "internal_error" });
      const logged = spy.mock.calls.map((c) => JSON.stringify(c)).join(" ");
      expect(logged).not.toMatch(/leak@example\.test/);
      expect(logged).not.toMatch(/token=abc123/);

      spy.mockRestore();
      User.prototype.save.mockRestore();
      if (savedCore === undefined) delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
      else process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = savedCore;
    });
  });

  describe("flag off parity", () => {
    beforeEach(() => {
      delete process.env[FLAG];
    });

    it("keeps legacy duplicate-key message", async () => {
      const payload = validPayload();
      await request(app).post("/api/users").send(payload);

      const dup = await request(app)
        .post("/api/users")
        .send(
          validPayload({
            userInfo: { email: payload.data.userInfo.email },
          }),
        );

      expect(dup.status).toBe(400);
      expect(dup.body.message).toBe("Email or username already exists (onboarding)");
    });
  });
});