const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const User = require("../../../shared/models/User");
const sharedAdminRoutes = require("../sharedAdmin.routes");

const app = express();
app.use(express.json());
app.use("/api/admin", sharedAdminRoutes);

const BASE_ENV = {
  ACCOUNT_TEAMS_ENABLED: "true",
  SHARED_ADMIN_API_ENABLED: "true",
  SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED: "true",
  SHARED_ADMIN_ORDERS_MODULE_ENABLED: "true",
  SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED: "true",
  SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED: "true",
};

const MODULES = [
  {
    id: "users-roles",
    flagEnv: null,
    samplePath: (orgId) => `/api/admin/orgs/${orgId}/members`,
    disabledSamplePath: (orgId) => `/api/admin/orgs/${orgId}/members/not-valid-id`,
    controlPath: (orgId) => `/api/admin/orgs/${orgId}/customers`,
    controlFlagEnv: "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED",
  },
  {
    id: "customers",
    flagEnv: "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED",
    samplePath: (orgId) => `/api/admin/orgs/${orgId}/customers`,
    disabledSamplePath: (orgId) => `/api/admin/orgs/${orgId}/customers/not-valid-id`,
    controlPath: (orgId) => `/api/admin/orgs/${orgId}/orders`,
    controlFlagEnv: "SHARED_ADMIN_ORDERS_MODULE_ENABLED",
  },
  {
    id: "orders",
    flagEnv: "SHARED_ADMIN_ORDERS_MODULE_ENABLED",
    samplePath: (orgId) => `/api/admin/orgs/${orgId}/orders`,
    disabledSamplePath: (orgId) => `/api/admin/orgs/${orgId}/orders/not-valid-id`,
    controlPath: (orgId) => `/api/admin/orgs/${orgId}/customers`,
    controlFlagEnv: "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED",
  },
  {
    id: "accounting",
    flagEnv: "SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED",
    samplePath: (orgId) => `/api/admin/orgs/${orgId}/accounting/settings`,
    disabledSamplePath: (orgId) => `/api/admin/orgs/${orgId}/accounting/documents/bad-id`,
    controlPath: (orgId) => `/api/admin/orgs/${orgId}/customers`,
    controlFlagEnv: "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED",
  },
  {
    id: "integrations",
    flagEnv: "SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED",
    samplePath: (orgId) => `/api/admin/orgs/${orgId}/integrations`,
    disabledSamplePath: (orgId) => `/api/admin/orgs/${orgId}/integrations/bad-id`,
    controlPath: (orgId) => `/api/admin/orgs/${orgId}/customers`,
    controlFlagEnv: "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED",
  },
];

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function tokenFor(userId) {
  return jwt.sign({ id: String(userId), role: "customer" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });
}

function applyEnv(overrides = {}) {
  Object.assign(process.env, { ...BASE_ENV, ...overrides });
}

function saveEnv(keys) {
  const saved = {};
  for (const key of keys) saved[key] = process.env[key];
  return saved;
}

function restoreEnv(saved) {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

describe("shared-admin flag-off & auth gate matrix", () => {
  const envKeys = [
    "ACCOUNT_TEAMS_ENABLED",
    "SHARED_ADMIN_API_ENABLED",
    "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED",
    "SHARED_ADMIN_ORDERS_MODULE_ENABLED",
    "SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED",
    "SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED",
  ];
  const savedEnv = saveEnv(envKeys);
  let userId;
  let token;
  const orgId = new mongoose.Types.ObjectId();

  beforeAll(() => {
    userId = new mongoose.Types.ObjectId();
    token = tokenFor(userId);
  });

  afterAll(async () => {
    await User.deleteOne({ _id: userId });
    restoreEnv(savedEnv);
  });

  beforeEach(async () => {
    applyEnv();
    await User.findOneAndUpdate(
      { _id: userId },
      {
        _id: userId,
        username: `matrix_${nonce()}`,
        email: `matrix_${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("SHARED_ADMIN_API_ENABLED off", () => {
    beforeEach(() => {
      process.env.SHARED_ADMIN_API_ENABLED = "false";
    });

    it.each(MODULES.map((m) => [m.id, m]))(
      "%s representative route: 401 unauthenticated, 503 module_disabled authenticated",
      async (_label, mod) => {
        const path = mod.samplePath(orgId);
        const unauth = await request(app).get(path);
        expect(unauth.status).toBe(401);

        const authed = await request(app).get(path).set("Authorization", `Bearer ${token}`);
        expect(authed.status).toBe(503);
        expect(authed.body.code).toBe("module_disabled");
      }
    );
  });

  describe("per-module flags off (API on)", () => {
    it.each(
      MODULES.filter((m) => m.flagEnv).map((m) => [m.id, m])
    )(
      "%s module disabled returns 503 module_disabled even with invalid id params",
      async (_label, mod) => {
        applyEnv({ [mod.flagEnv]: "false" });
        const disabled = await request(app)
          .get(mod.disabledSamplePath(orgId))
          .set("Authorization", `Bearer ${token}`);
        expect(disabled.status).toBe(503);
        expect(disabled.body.code).toBe("module_disabled");

        const sample = await request(app)
          .get(mod.samplePath(orgId))
          .set("Authorization", `Bearer ${token}`);
        expect(sample.status).toBe(503);
        expect(sample.body.code).toBe("module_disabled");
      }
    );

    it.each(
      MODULES.filter((m) => m.flagEnv).map((m) => [m.id, m])
    )("%s module disabled does not disable other modules", async (_label, mod) => {
      applyEnv({ [mod.flagEnv]: "false" });
      const control = await request(app)
        .get(mod.controlPath(orgId))
        .set("Authorization", `Bearer ${token}`);
      expect(control.body.code).not.toBe("module_disabled");
      expect(control.status).not.toBe(503);
    });

    it("users-roles stays available when individual module flags are off", async () => {
      applyEnv({
        SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED: "false",
        SHARED_ADMIN_ORDERS_MODULE_ENABLED: "false",
        SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED: "false",
        SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED: "false",
      });
      const members = await request(app)
        .get(`/api/admin/orgs/${orgId}/members`)
        .set("Authorization", `Bearer ${token}`);
      expect(members.body.code).not.toBe("module_disabled");
      expect(members.status).not.toBe(503);
    });
  });
});