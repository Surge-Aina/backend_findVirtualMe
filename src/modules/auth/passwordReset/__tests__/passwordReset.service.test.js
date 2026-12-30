jest.mock("../../../../shared/models/User", () => ({
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

jest.mock("../../../../shared/services/emailService", () => ({
  sendPasswordResetEmail: jest.fn().mockResolvedValue(),
}));

const User = require("../../../../shared/models/User");
const { sendPasswordResetEmail } = require("../../../../shared/services/emailService");
const bcrypt = require("bcrypt");
const crypto = require("crypto");

const FLAG = "FEATURE_PASSWORD_RESET_HARDENING_ENABLED";

describe("passwordReset.service", () => {
  let savedFlag;

  beforeEach(() => {
    jest.clearAllMocks();
    savedFlag = process.env[FLAG];
    delete process.env[FLAG];
    process.env.FRONTEND_URL = "http://localhost:5173";
    jest.resetModules();
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
  });

  function loadService() {
    return require("../passwordReset.service");
  }

  it("forgotPassword requires email", async () => {
    const passwordResetService = loadService();
    const r = await passwordResetService.forgotPassword("");
    expect(r.success).toBe(false);
    expect(r.message).toBe("Email is required");
    expect(User.findOne).not.toHaveBeenCalled();
  });

  it("forgotPassword returns generic message when user missing", async () => {
    const passwordResetService = loadService();
    User.findOne.mockResolvedValue(null);

    const r = await passwordResetService.forgotPassword("x@y.com");

    expect(r.success).toBe(true);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  it("forgotPassword sends email when user exists", async () => {
    const passwordResetService = loadService();
    const user = {
      email: "a@b.com",
      name: "n",
      save: jest.fn().mockResolvedValue(),
    };
    User.findOne.mockResolvedValue(user);

    const r = await passwordResetService.forgotPassword("a@b.com");

    expect(r.success).toBe(true);
    expect(user.save).toHaveBeenCalled();
    expect(User.findOneAndUpdate).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(sendPasswordResetEmail).toHaveBeenCalled();
  });

  it("resetPassword requires token and password", async () => {
    const passwordResetService = loadService();
    const r = await passwordResetService.resetPassword("", "x");
    expect(r.success).toBe(false);
  });

  it("resetPassword invalid token", async () => {
    const passwordResetService = loadService();
    User.findOne.mockResolvedValue(null);

    const r = await passwordResetService.resetPassword("tok", "Aa1!aaaaaa");

    expect(r.success).toBe(false);
  });

  it("resetPassword rejects same password", async () => {
    const passwordResetService = loadService();
    User.findOne.mockResolvedValue({
      password: "hashed",
      save: jest.fn(),
    });
    bcrypt.compare = jest.fn().mockResolvedValue(true);

    const r = await passwordResetService.resetPassword("tok", "Aa1!aaaaaa");

    expect(r.success).toBe(false);
    expect(r.message).toMatch(/different/);
  });

  it("resetPassword rejects weak password", async () => {
    const passwordResetService = loadService();
    User.findOne.mockResolvedValue({
      password: "hashed",
      save: jest.fn(),
    });
    bcrypt.compare = jest.fn().mockResolvedValue(false);

    const r = await passwordResetService.resetPassword("tok", "weak");

    expect(r.success).toBe(false);
  });

  it("resetPassword succeeds", async () => {
    const passwordResetService = loadService();
    const user = {
      password: "oldhash",
      save: jest.fn().mockResolvedValue(),
      resetPasswordToken: "h",
      resetPasswordExpires: Date.now() + 99999,
    };
    User.findOne.mockResolvedValue(user);
    bcrypt.compare = jest.fn().mockResolvedValue(false);
    bcrypt.genSalt = jest.fn().mockResolvedValue("salt");
    bcrypt.hash = jest.fn().mockResolvedValue("newhash");

    const r = await passwordResetService.resetPassword("rawtok", "Aa1!aaaaaa");

    expect(r.success).toBe(true);
    expect(user.save).toHaveBeenCalled();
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

    it("forgotPassword rejects invalid email before query", async () => {
      const passwordResetService = loadService();
      const r = await passwordResetService.forgotPassword("");
      expect(r).toEqual({ success: false, message: "Email is required" });
      expect(User.findOne).not.toHaveBeenCalled();
    });

    it("stores reset token via user.save", async () => {
      const passwordResetService = loadService();
      const user = {
        _id: "uid",
        email: "a@b.com",
        name: "n",
        save: jest.fn().mockResolvedValue(),
      };
      User.findOne.mockResolvedValue(user);

      await passwordResetService.forgotPassword("a@b.com");

      expect(user.save).toHaveBeenCalled();
      expect(User.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("forgotPassword rejects invalid email shape before query", async () => {
      const passwordResetService = loadService();
      const r = await passwordResetService.forgotPassword("not-an-email");
      expect(r).toEqual({ success: false, message: "Email is required" });
      expect(User.findOne).not.toHaveBeenCalled();
    });

    it("stores reset token fields via targeted findOneAndUpdate by _id", async () => {
      const passwordResetService = loadService();
      const user = {
        _id: "user123",
        email: "a@b.com",
        name: "n",
        save: jest.fn(),
      };
      User.findOne.mockResolvedValue(user);
      User.findOneAndUpdate.mockResolvedValue(user);

      await passwordResetService.forgotPassword("a@b.com");

      expect(User.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: "user123" },
        expect.objectContaining({
          $set: expect.objectContaining({
            resetPasswordToken: expect.any(String),
            resetPasswordExpires: expect.any(Number),
          }),
        }),
      );
      expect(user.save).not.toHaveBeenCalled();
      const expires = User.findOneAndUpdate.mock.calls[0][1].$set.resetPasswordExpires;
      expect(expires).toBeGreaterThan(Date.now());
      expect(expires).toBeLessThanOrEqual(Date.now() + 15 * 60 * 1000 + 5000);
    });

    it("resetPassword rejects non-string password with strength message before compare", async () => {
      const passwordResetService = loadService();
      User.findOne.mockResolvedValue({
        _id: "u1",
        password: "hashed",
      });
      bcrypt.compare = jest.fn();

      const r = await passwordResetService.resetPassword("tok", 12345);

      expect(r.success).toBe(false);
      expect(r.message).toMatch(/at least 8 characters/);
      expect(bcrypt.compare).not.toHaveBeenCalled();
    });

    it("hashResetToken coerces token with String when hardening on", () => {
      const passwordResetService = loadService();
      const raw = { toString: () => "abc" };
      const flagged = crypto
        .createHash("sha256")
        .update(String(raw))
        .digest("hex");
      User.findOne.mockResolvedValue(null);
      return passwordResetService.resetPassword(raw, "Aa1!aaaaaa").then(() => {
        expect(User.findOne).toHaveBeenCalledWith(
          expect.objectContaining({ resetPasswordToken: flagged }),
        );
      });
    });
  });

  describe("flag off hashResetToken", () => {
    it("passes token to crypto without String coercion", async () => {
      const passwordResetService = loadService();
      const token = "fixedtoken";
      const expected = crypto.createHash("sha256").update(token).digest("hex");
      User.findOne.mockResolvedValue(null);

      await passwordResetService.resetPassword(token, "Aa1!aaaaaa");

      expect(User.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ resetPasswordToken: expected }),
      );
    });
  });
});
