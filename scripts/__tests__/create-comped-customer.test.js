const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const mongoose = require("mongoose");
const User = require("../../src/shared/models/User");
const Subscriptions = require("../../src/shared/models/Subscriptions");

const SCRIPT = path.join(__dirname, "..", "create-comped-customer.js");

const SPAWN_TIMEOUT_MS = 60_000;

/** Child must not inherit synthetic Stripe keys from setup.js (network hang on list()). */
function childProcessEnv(overrides = {}) {
  const uri = testMongoUri();
  if (!uri) {
    throw new Error("Jest MongoMemoryServer URI is not available");
  }
  return {
    ...process.env,
    ...overrides,
    MONGODB_URI: uri,
    STRIPE_SECRET_KEY_TEST: "",
    STRIPE_SECRET_KEY_LIVE: "",
    STRIPE_MODE: "",
  };
}

function testMongoUri() {
  const client = mongoose.connection.getClient();
  const fromClient = client?.s?.url;
  if (fromClient) return fromClient;
  if (mongoose.connection.readyState !== 1) return "";
  const { host, port, name } = mongoose.connection;
  if (!host) return process.env.MONGODB_URI || "";
  const portPart = port ? `:${port}` : "";
  return `mongodb://${host}${portPart}/${name || "test"}`;
}

function runScript(env, extraArgs = []) {
  const result = spawnSync(process.execPath, [SCRIPT, ...extraArgs], {
    env: childProcessEnv(env),
    encoding: "utf8",
    timeout: SPAWN_TIMEOUT_MS,
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error?.code === "ETIMEDOUT") {
    throw new Error(
      `create-comped-customer.js timed out after ${SPAWN_TIMEOUT_MS}ms: ${result.stderr || result.stdout || ""}`
    );
  }
  return result;
}

function parseScriptStdout(stdout) {
  const lines = String(stdout || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

describe("create-comped-customer.js", () => {
  it("does not print password, email, or name", async () => {
    const stamp = `${Date.now()}_${Math.random()}`;
    const email = `comped_script_${stamp}@example.com`;
    const username = `comped_user_${stamp}`;
    const passwordOut = path.join(os.tmpdir(), `comped-pass-${stamp}.txt`);

    const result = runScript(
      {
        EMAIL: email,
        NAME: "Comped Script User",
        USERNAME: username,
        COMPED_PLAN: "pro",
      },
      ["--password-out", passwordOut]
    );

    const combined = `${result.stdout || ""}${result.stderr || ""}`;
    expect(result.status).toBe(0);
    expect(combined).not.toMatch(/Comped Script User/);
    expect(combined).not.toMatch(new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    if (fs.existsSync(passwordOut)) {
      const password = fs.readFileSync(passwordOut, "utf8").trim();
      expect(password.length).toBeGreaterThan(16);
      expect(combined).not.toContain(password);
      fs.unlinkSync(passwordOut);
    }

    const parsed = parseScriptStdout(result.stdout);
    expect(parsed.userId).toMatch(/^[a-f0-9]{24}$/i);
    expect(combined).not.toMatch(/@/);

    const user = await User.findById(parsed.userId).lean();
    expect(user.comped).toBe(true);
    expect(user.compedPlan).toBe("pro");
    expect(user.isDemo).toBe(false);

    await User.deleteOne({ _id: user._id });
  });

  it("exits non-zero when converting a user with an active subscription", async () => {
    const stamp = `${Date.now()}_${Math.random()}`;
    const email = `comped_blocked_${stamp}@example.com`;
    const username = `comped_blocked_${stamp}`;
    const passwordOut = path.join(os.tmpdir(), `comped-pass-blocked-${stamp}.txt`);

    await User.create({
      email,
      username,
      password: "hashed",
      role: "customer",
      comped: false,
      stripeCustomerId: "cus_blocked_sub",
    });
    await Subscriptions.create({
      email,
      customerId: "cus_blocked_sub",
      subscriptionId: "sub_blocked",
      status: "active",
    });

    const result = runScript(
      {
        EMAIL: email,
        NAME: "Blocked User",
        USERNAME: username,
        COMPED_PLAN: "pro",
      },
      ["--password-out", passwordOut]
    );

    const combined = `${result.stdout || ""}${result.stderr || ""}`;
    expect(result.status).not.toBe(0);
    expect(combined).toContain("HAS_ACTIVE_SUBSCRIPTION");
    expect(combined).not.toContain(email);
    expect(combined).not.toContain("Blocked User");

    await User.deleteOne({ email });
    await Subscriptions.deleteOne({ customerId: "cus_blocked_sub" });
  });

  it("is idempotent by email", async () => {
    const stamp = `${Date.now()}_${Math.random()}`;
    const email = `comped_idempotent_${stamp}@example.com`;
    const username = `comped_idem_${stamp}`;
    const passwordOut = path.join(os.tmpdir(), `comped-pass-idem-${stamp}.txt`);

    const env = {
      EMAIL: email,
      NAME: "Idempotent User",
      USERNAME: username,
      COMPED_PLAN: "basic",
    };

    const first = runScript(env, ["--password-out", passwordOut]);
    expect(first.status).toBe(0);
    const firstId = parseScriptStdout(first.stdout).userId;

    const second = runScript({ ...env, COMPED_PLAN: "pro" }, ["--password-out", passwordOut]);
    expect(second.status).toBe(0);
    const secondId = parseScriptStdout(second.stdout).userId;

    expect(firstId).toBe(secondId);
    const count = await User.countDocuments({ email });
    expect(count).toBe(1);

    const user = await User.findById(firstId).lean();
    expect(user.compedPlan).toBe("pro");
    await User.deleteOne({ _id: user._id });
    if (fs.existsSync(passwordOut)) fs.unlinkSync(passwordOut);
  });
});