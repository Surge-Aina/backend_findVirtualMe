const mongoose = require("mongoose");
const User = require("../../../shared/models/User");
const ApiKey = require("../apiKey.model");
const {
  createKey,
  rotateKey,
  revokeKey,
  authenticate,
  ApiKeyError,
} = require("../apiKey.service");

const FLAG = "FEATURE_API_KEY_ATOMIC_ROTATION_ENABLED";
const SCOPES = ["sites:read"];

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createOwner() {
  const id = nonce();
  return User.create({
    username: `akr_${id}`,
    email: `akr.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

describe("API key atomic rotation", () => {
  let savedFlag;

  beforeEach(() => {
    savedFlag = process.env[FLAG];
    process.env.PUBLIC_API_KEY_PEPPER = process.env.PUBLIC_API_KEY_PEPPER || "synthetic-pepper";
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("allows only one winner for concurrent rotations", async () => {
      const owner = await createOwner();
      const created = await createKey({
        userId: owner._id,
        name: "connector",
        scopes: SCOPES,
      });

      const results = await Promise.allSettled([
        rotateKey({ userId: owner._id, keyId: created.apiKey.id }),
        rotateKey({ userId: owner._id, keyId: created.apiKey.id }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toBeInstanceOf(ApiKeyError);
      expect([409]).toContain(rejected[0].reason.status);

      const active = await ApiKey.countDocuments({ userId: owner._id, revokedAt: null });
      expect(active).toBe(1);

      const winnerSecret = fulfilled[0].value.secret;
      expect(await authenticate(winnerSecret)).toBeTruthy();
      expect(await authenticate(created.secret)).toBeNull();
    });

    it("returns key_revoked when revocation wins before rotation claims", async () => {
      const owner = await createOwner();
      const created = await createKey({
        userId: owner._id,
        name: "rev-first",
        scopes: SCOPES,
      });

      await revokeKey({ userId: owner._id, keyId: created.apiKey.id });
      await expect(rotateKey({ userId: owner._id, keyId: created.apiKey.id })).rejects.toMatchObject({
        status: 409,
        code: "key_revoked",
      });
      expect(await ApiKey.countDocuments({ userId: owner._id, revokedAt: null })).toBe(0);
    });

    it("returns not_found for malformed key ids before revoke query", async () => {
      const owner = await createOwner();
      await expect(
        revokeKey({ userId: owner._id, keyId: "not-a-valid-object-id" })
      ).rejects.toMatchObject({
        status: 404,
        code: "not_found",
        message: "API key not found",
      });
    });

    it("preserves name and scopes on the replacement", async () => {
      const owner = await createOwner();
      const created = await createKey({
        userId: owner._id,
        name: "preserve-me",
        scopes: SCOPES,
      });
      const rotated = await rotateKey({ userId: owner._id, keyId: created.apiKey.id });
      expect(rotated.apiKey.name).toBe("preserve-me");
      expect(rotated.apiKey.scopes).toEqual(SCOPES);
    });
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("parity when flag %s", (_label, value) => {
    beforeEach(() => {
      if (value === undefined) delete process.env[FLAG];
      else process.env[FLAG] = value;
    });

    it("returns not_found when revoking a malformed key id", async () => {
      const owner = await createOwner();
      await expect(
        revokeKey({ userId: owner._id, keyId: "bad-id-value" })
      ).rejects.toMatchObject({
        status: 404,
        code: "not_found",
        message: "API key not found",
      });
    });

    it("rotates keys with the legacy flow", async () => {
      const owner = await createOwner();
      const created = await createKey({
        userId: owner._id,
        name: "legacy-rotate",
        scopes: SCOPES,
      });
      const rotated = await rotateKey({ userId: owner._id, keyId: created.apiKey.id });
      expect(rotated.secret).toMatch(/^fvm_/);
      expect(await authenticate(rotated.secret)).toBeTruthy();
    });
  });
});