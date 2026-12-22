const ENV_KEYS = [
  "FRONTEND_ORIGIN",
  "CORS_ORIGIN",
  "CORS_ADDITIONAL_ORIGINS",
  "FRONTEND_URL",
  "ADMIN_FRONTEND_URL",
  "PUBLIC_APP_URL",
];

function snapshotEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(saved) {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

function loadCorsOptions(envOverrides = {}) {
  const saved = snapshotEnv();
  for (const key of ENV_KEYS) {
    delete process.env[key];
  }
  Object.assign(process.env, envOverrides);

  jest.resetModules();
  jest.doMock("cors", () => jest.fn((options) => options));
  jest.doMock("../../models/User", () => ({
    exists: jest.fn().mockResolvedValue(false),
  }));

  const corsOptions = require("../cors.middleware");
  restoreEnv(saved);
  return corsOptions;
}

async function assertAllowed(corsOptions, origin) {
  const callback = jest.fn();
  corsOptions.origin(origin, callback);
  await new Promise((resolve) => setImmediate(resolve));
  expect(callback).toHaveBeenCalledWith(null, true);
}

async function assertBlocked(corsOptions, origin) {
  const callback = jest.fn();
  corsOptions.origin(origin, callback);
  await new Promise((resolve) => setImmediate(resolve));
  expect(callback).toHaveBeenCalledWith(expect.any(Error));
}

describe("cors.middleware configured origins", () => {
  const railwayFrontend = "https://frontend-production-4f23b673.up.railway.app";

  it("allows exact origins from FRONTEND_ORIGIN, CORS_ORIGIN, and CORS_ADDITIONAL_ORIGINS", async () => {
    const corsOptions = loadCorsOptions({
      FRONTEND_ORIGIN: railwayFrontend,
      CORS_ORIGIN: "https://app.example.test",
      CORS_ADDITIONAL_ORIGINS: " https://extra.example.test ,https://other.example.test ",
    });

    await assertAllowed(corsOptions, railwayFrontend);
    await assertAllowed(corsOptions, "https://app.example.test");
    await assertAllowed(corsOptions, "https://extra.example.test");
  });

  it("rejects unrelated and unconfigured railway hosts", async () => {
    const corsOptions = loadCorsOptions({
      FRONTEND_ORIGIN: railwayFrontend,
    });

    await assertBlocked(corsOptions, "https://evil.example.test");
    await assertBlocked(corsOptions, "https://other-app.up.railway.app");
  });
});