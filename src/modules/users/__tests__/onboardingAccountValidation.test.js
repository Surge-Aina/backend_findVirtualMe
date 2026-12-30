const express = require("express");
const request = require("supertest");
const bcrypt = require("bcrypt");
const User = require("../../../shared/models/User");
const { isOnboardingAccountValidationEnabled } = require("../../../shared/config/onboardingAccountValidation");
const userRoutes = require("../users.routes");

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
  const userInfo = {
    email: `onboard_${id}@example.test`,
    password: VALID_PASSWORD,
    username: `onboard_${id}`,
    phone: "555-0100",
    location: "Austin, TX",
    ...overrides.userInfo,
  };
  return {
    data: {
      userInfo,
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
    expect(isOnboardingAccountValidationEnabled({ [FLAG]: "TRUE" })).toBe(false);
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
        .send(validPayload({ userInfo: { email: [] } }));

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_error");
      expect(await User.countDocuments({})).toBe(before);
    });

    it("rejects whitespace-only email before hashing", async () => {
      const hashSpy = jest.spyOn(bcrypt, "hash");
      const res = await request(app)
        .post("/api/users")
        .send(validPayload({ userInfo: { email: "   " } }));

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_error");
      expect(hashSpy).not.toHaveBeenCalled();
      hashSpy.mockRestore();
    });

    it("rejects whitespace-only username before hashing", async () => {
      const hashSpy = jest.spyOn(bcrypt, "hash");
      const res = await request(app)
        .post("/api/users")
        .send(validPayload({ userInfo: { username: "   " } }));

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("validation_error");
      expect(hashSpy).not.toHaveBeenCalled();
      hashSpy.mockRestore();
    });

    it("trims padded email and username on success", async () => {
      const id = nonce();
      const body = validPayload({
        userInfo: {
          email: `  padded_${id}@example.test  `,
          username: `  user_${id}  `,
        },
      });
      const res = await request(app).post("/api/users").send(body);

      expect(res.status).toBe(201);
      const stored = await User.findOne({ email: `padded_${id}@example.test` });
      expect(stored.username).toBe(`user_${id}`);
    });

    it("hashes password exactly as supplied without trimming", async () => {
      const password = ` ${VALID_PASSWORD} `;
      const body = validPayload({ userInfo: { password } });
      const res = await request(app).post("/api/users").send(body);

      expect(res.status).toBe(201);
      const stored = await User.findOne({ email: body.data.userInfo.email.toLowerCase() });
      expect(await bcrypt.compare(password, stored.password)).toBe(true);
      expect(await bcrypt.compare(VALID_PASSWORD, stored.password)).toBe(false);
    });

    it("accepts null skills and omitted optional names", async () => {
      const payload = validPayload({
        userInfo: { businessName: "Acme" },
        data: { skills: null, goal: "grow-business" },
      });
      delete payload.data.userInfo.firstName;
      delete payload.data.userInfo.lastName;

      const res = await request(app).post("/api/users").send(payload);
      expect(res.status).toBe(201);
      const stored = await User.findOne({ email: payload.data.userInfo.email.toLowerCase() });
      expect(stored.skills).toBeNull();
      expect(stored.firstName).toBeUndefined();
      expect(stored.lastName).toBeUndefined();
      expect(stored.role).toBe("customer");
    });

    it("creates a user for a valid payload", async () => {
      const body = validPayload();
      const res = await request(app).post("/api/users").send(body);

      expect(res.status).toBe(201);
      expect(res.body.user.email).toBe(body.data.userInfo.email.toLowerCase());
      const stored = await User.findOne({ email: body.data.userInfo.email.toLowerCase() });
      expect(stored).toBeTruthy();
      expect(stored.role).toBe("customer");
      const matches = await bcrypt.compare(VALID_PASSWORD, stored.password);
      expect(matches).toBe(true);
    });

    it("returns 400 when email or username already exists", async () => {
      const payload = validPayload();
      await request(app).post("/api/users").send(payload);

      const dupEmail = await request(app)
        .post("/api/users")
        .send(validPayload({ userInfo: { email: payload.data.userInfo.email } }));
      expect(dupEmail.status).toBe(400);
      expect(dupEmail.body.message).toBe("Email or username already exists (onboarding)");

      const id = nonce();
      const dupUsername = await request(app)
        .post("/api/users")
        .send(
          validPayload({
            userInfo: {
              username: payload.data.userInfo.username,
              email: `other_${id}@example.test`,
            },
          })
        );
      expect(dupUsername.status).toBe(400);
      expect(dupUsername.body.message).toBe("Email or username already exists (onboarding)");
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
      expect(logged).toMatch(/\[REDACTED_EMAIL\]/);

      spy.mockRestore();
      User.prototype.save.mockRestore();
      if (savedCore === undefined) delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
      else process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = savedCore;
    });
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("flag off parity (%s)", (_label, flagValue) => {
    beforeEach(() => {
      if (flagValue === undefined) delete process.env[FLAG];
      else process.env[FLAG] = flagValue;
    });

    async function postAddUser(path, body) {
      return request(app).post(path).send(body);
    }

    it("keeps legacy duplicate-key message on POST /api/users and /api/users/addUser", async () => {
      const payload = validPayload();
      await postAddUser("/api/users", payload);

      for (const path of ["/api/users", "/api/users/addUser"]) {
        const dup = await postAddUser(
          path,
          validPayload({ userInfo: { email: payload.data.userInfo.email } })
        );
        expect(dup.status).toBe(400);
        expect(dup.body.message).toBe("Email or username already exists (onboarding)");
      }
    });

    it("returns 400 when data is missing", async () => {
      const res = await postAddUser("/api/users", {});
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Data not sent");
    });

    it("returns 500 when userInfo is missing", async () => {
      const res = await postAddUser("/api/users", { data: { goal: "job" } });
      expect(res.status).toBe(500);
    });
  });
});