const express = require("express");
const request = require("supertest");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const User = require("../../../../shared/models/User");
const authRoutes = require("../../auth.http.routes");
const passwordResetService = require("../passwordReset.service");
const {
  isPasswordResetHardeningEnabled,
} = require("../../../../shared/config/passwordResetHardening");
const {
  errorDetailForLogPasswordReset,
  errorMessageForLogPasswordReset,
} = require("../../../../shared/logging/logSafeError");

jest.mock("../../../../shared/services/emailService", () => ({
  sendPasswordResetEmail: jest.fn().mockResolvedValue(),
}));

const { sendPasswordResetEmail } = require("../../../../shared/services/emailService");

const FLAG = "FEATURE_PASSWORD_RESET_HARDENING_ENABLED";
const EMAIL_FLAG = "FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED";

const app = express();
app.use(express.json());
app.use("/api/auth", authRoutes);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createLocalUser(email) {
  const id = nonce();
  const normalized = email.trim().toLowerCase();
  const hashed = await bcrypt.hash("OldPass1!", 10);
  return User.create({
    name: "Synthetic",
    username: `u_${id}`,
    email: normalized,
    password: hashed,
    authProvider: "local",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
  });
}

async function createGoogleUser(email) {
  const id = nonce();
  return User.create({
    name: "Google",
    username: `google_${id}`,
    email: email.trim().toLowerCase(),
    authProvider: "google",
    googleId: `gid_${id}`,
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
  });
}

describe("password reset hardening", () => {
  let savedFlag;
  let savedEmailFlag;

  beforeEach(() => {
    savedFlag = process.env[FLAG];
    savedEmailFlag = process.env[EMAIL_FLAG];
    process.env.FRONTEND_URL = "http://localhost:5173";
    sendPasswordResetEmail.mockClear();
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
    if (savedEmailFlag === undefined) delete process.env[EMAIL_FLAG];
    else process.env[EMAIL_FLAG] = savedEmailFlag;
  });

  it("flag is true only when FEATURE_PASSWORD_RESET_HARDENING_ENABLED is exactly true", () => {
    expect(isPasswordResetHardeningEnabled({})).toBe(false);
    expect(isPasswordResetHardeningEnabled({ [FLAG]: "TRUE" })).toBe(false);
    expect(isPasswordResetHardeningEnabled({ [FLAG]: "true" })).toBe(true);
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("forgot-password matches mixed-case email for local users", async () => {
      const localPart = `mix_${nonce()}`;
      const email = `${localPart}@example.test`;
      await createLocalUser(email);

      const res = await request(app)
        .post("/api/auth/forgot-password")
        .send({ email: `  ${localPart.toUpperCase()}@EXAMPLE.TEST  ` });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: "If email exists, reset link sent",
      });
      expect(sendPasswordResetEmail).toHaveBeenCalled();
    });

    it("returns email required for invalid email shape without querying users", async () => {
      const findSpy = jest.spyOn(User, "findOne");
      const res = await request(app).post("/api/auth/forgot-password").send({ email: "not-an-email" });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: false, message: "Email is required" });
      expect(sendPasswordResetEmail).not.toHaveBeenCalled();
      expect(findSpy).not.toHaveBeenCalled();
      findSpy.mockRestore();
    });

    it("consumes reset token atomically so reuse fails", async () => {
      const email = `atomic_${nonce()}@example.test`;
      await createLocalUser(email);
      await passwordResetService.forgotPassword(email);
      const resetURL = sendPasswordResetEmail.mock.calls[0][2];
      const token = resetURL.split("/reset-password/")[1];
      const newPassword = "NewPass1!";

      const first = await request(app)
        .post(`/api/auth/reset-password/${token}`)
        .send({ password: newPassword });
      expect(first.status).toBe(200);
      expect(first.body.success).toBe(true);

      const second = await request(app)
        .post(`/api/auth/reset-password/${token}`)
        .send({ password: "Another1!" });
      expect(second.status).toBe(400);
      expect(second.body.message).toBe("Invalid or expired token");
    });

    it("scrubs reset secrets from error logs when hardening and email logging are on", () => {
      process.env[EMAIL_FLAG] = "true";
      const secretToken = crypto.randomBytes(16).toString("hex");
      const err = new Error(
        `delivery failed user@example.test token=${secretToken} /reset-password/${secretToken}`,
      );
      const detail = errorDetailForLogPasswordReset(err);
      const msg = errorMessageForLogPasswordReset(err);
      const blob = JSON.stringify({ detail, msg });
      expect(blob).not.toContain(secretToken);
      expect(blob).not.toMatch(/user@example\.test/);
      expect(blob).toContain("token=[REDACTED]");
      expect(blob).toContain("/reset-password/[REDACTED]");
      expect(err.message).toContain(secretToken);
    });

    it("redacts full reset token paths before phone redaction when digits appear mid-token", () => {
      process.env[EMAIL_FLAG] = "true";
      const secretToken = "aab1234567890ccddeeff001122334455";
      const err = new Error(
        `delivery failed reset@example.test token=${secretToken} /reset-password/${secretToken}`,
      );
      const detail = errorDetailForLogPasswordReset(err);
      const msg = errorMessageForLogPasswordReset(err);
      const blob = JSON.stringify({ detail, msg });
      expect(blob).not.toContain(secretToken);
      expect(blob).not.toContain("1234567890");
      expect(blob).not.toContain("001122334455");
      expect(blob).not.toMatch(/reset@example\.test/);
      expect(blob).toContain("token=[REDACTED]");
      expect(blob).toContain("/reset-password/[REDACTED]");
      expect(err.message).toContain(secretToken);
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

    it("keeps legacy forgot-password validation for empty email", async () => {
      const res = await request(app).post("/api/auth/forgot-password").send({ email: "" });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: false, message: "Email is required" });
    });

    it("does not scrub password-reset log helpers when hardening is off", () => {
      delete process.env[EMAIL_FLAG];
      const token = "aab1234567890ccddeeff";
      const err = new Error(`token=${token} /reset-password/${token}`);
      expect(errorDetailForLogPasswordReset(err)).toBe(err);
      expect(errorMessageForLogPasswordReset(err)).toBe(err.message);
    });

    it("still attempts reset email for google users when hardening is off", async () => {
      const googleEmail = `legacy_google_${nonce()}@example.test`;
      await createGoogleUser(googleEmail);
      const res = await request(app)
        .post("/api/auth/forgot-password")
        .send({ email: googleEmail });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(sendPasswordResetEmail).toHaveBeenCalled();
    });
  });
});