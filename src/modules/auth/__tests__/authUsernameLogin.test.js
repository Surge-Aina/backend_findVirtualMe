const express = require("express");
const request = require("supertest");
const bcrypt = require("bcrypt");
const User = require("../../../shared/models/User");
const authRoutes = require("../auth.http.routes");

const FLAG = "FEATURE_AUTH_USERNAME_LOGIN_ENABLED";

const app = express();
app.use(express.json());
app.use("/api/auth", authRoutes);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createLocalUser({ username, email, password }) {
  const id = nonce();
  const hashed = await bcrypt.hash(password, 10);
  return User.create({
    name: "Synthetic",
    username,
    email,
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
    email,
    authProvider: "google",
    googleId: `gid_${id}`,
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
  });
}

describe("auth username login (flag on)", () => {
  let savedEnv;

  beforeEach(() => {
    savedEnv = process.env[FLAG];
    process.env[FLAG] = "true";
  });

  afterEach(() => {
    if (savedEnv === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedEnv;
  });

  it("signs in with username, email, or uppercased email", async () => {
    const password = "synthetic-password";
    await createLocalUser({
      username: "synthetic-user",
      email: "synthetic-user@example.test",
      password,
    });

    for (const body of [
      { email: "synthetic-user", password },
      { email: "synthetic-user@example.test", password },
      { email: "SYNTHETIC-USER@EXAMPLE.TEST", password },
    ]) {
      const res = await request(app).post("/api/auth/login").send(body);
      expect(res.status).toBe(201);
      expect(res.body.token).toBeTruthy();
      expect(res.body.message).toBe("logged in successfully");
    }
  });

  it("returns identical 400 for unknown user, wrong password, and passwordless Google", async () => {
    const password = "synthetic-password";
    const knownEmail = `known_${nonce()}@example.test`;
    await createLocalUser({
      username: `known_${nonce()}`,
      email: knownEmail,
      password,
    });
    const googleEmail = `google_${nonce()}@example.test`;
    await createGoogleUser(googleEmail);

    const responses = [];
    responses.push(
      await request(app)
        .post("/api/auth/login")
        .send({ email: `missing_${nonce()}@example.test`, password })
    );
    responses.push(
      await request(app)
        .post("/api/auth/login")
        .send({ email: knownEmail, password: "wrong" })
    );
    responses.push(
      await request(app)
        .post("/api/auth/login")
        .send({ email: googleEmail, password })
    );

    for (const res of responses) {
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ message: "Invalid credentials" });
    }
  });

  it("rejects non-string login and signup fields with 400 and creates no user", async () => {
    const before = await User.countDocuments({});
    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: [], password: "x" });
    expect(loginRes.status).toBe(400);

    const signupRes = await request(app).post("/api/auth/signup").send({
      name: "X",
      username: {},
      email: "a@example.test",
      password: "secret",
    });
    expect(signupRes.status).toBe(400);
    expect(signupRes.body.error).toBe("validation_error");
    expect(await User.countDocuments({})).toBe(before);
  });

  it("returns conflicting trimmed email and username fields with 400", async () => {
    const res = await request(app).post("/api/auth/login").send({
      email: "one@example.test",
      username: "other",
      password: "secret",
    });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Invalid credentials");
  });

  it("scrubs signup errors in logs when core safe logging is off", async () => {
    const savedCore = process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const sensitive = new Error("signup failed token=abc123 for user@example.test");
    jest.spyOn(User.prototype, "save").mockRejectedValueOnce(sensitive);

    const res = await request(app).post("/api/auth/signup").send({
      name: "Synth",
      username: `u_${nonce()}`,
      email: `signup_${nonce()}@example.test`,
      password: "synthetic-password",
    });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "internal_error" });
    const logged = spy.mock.calls.map((c) => JSON.stringify(c)).join(" ");
    expect(logged).not.toMatch(/user@example\.test/);
    expect(logged).not.toMatch(/token=abc123/);

    spy.mockRestore();
    User.prototype.save.mockRestore();
    if (savedCore === undefined) delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    else process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = savedCore;
  });

  it("logs safely and returns generic 500 on unexpected login failure", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.spyOn(User, "findOne").mockRejectedValueOnce(new Error("db blowup with secret@example.test"));

    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: "any@example.test", password: "pw" });

    expect(res.status).toBe(500);
    expect(res.body.error).toBeUndefined();
    expect(res.body.message).toBe("error loggin in");
    const logged = spy.mock.calls.map((c) => JSON.stringify(c)).join(" ");
    expect(logged).not.toMatch(/secret@example\.test/);
    expect(logged).toMatch(/\[REDACTED_EMAIL\]/);

    spy.mockRestore();
    User.findOne.mockRestore();
  });
});

describe.each([
  ["unset", undefined],
  ["false", "false"],
  ["TRUE", "TRUE"],
])("auth username login parity when flag %s", (_label, flagValue) => {
  let savedEnv;

  beforeEach(() => {
    savedEnv = process.env[FLAG];
    if (flagValue === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagValue;
  });

  afterEach(() => {
    if (savedEnv === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedEnv;
  });

  it("login unknown user keeps main message", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: `missing_${nonce()}@example.test`, password: "x" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("User not found for this portfolio");
  });

  it("signup with object username still queries with empty string username", async () => {
    const findSpy = jest.spyOn(User, "findOne");
    await request(app).post("/api/auth/signup").send({
      name: "Operator",
      username: { $gt: "" },
      email: `obj_${nonce()}@example.test`,
      password: "synthetic-password",
    });
    const usernameCalls = findSpy.mock.calls.filter((call) =>
      Object.prototype.hasOwnProperty.call(call[0], "username")
    );
    expect(usernameCalls[0][0].username).toBe("");
    findSpy.mockRestore();
  });
});