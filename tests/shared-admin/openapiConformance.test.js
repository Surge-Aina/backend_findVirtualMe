const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const fs = require("fs");
const path = require("path");
const Account = require("../../src/modules/account-teams/models/Account");
const AccountMembership = require("../../src/modules/account-teams/models/AccountMembership");
const User = require("../../src/shared/models/User");
const SharedAdminOrder = require("../../src/modules/shared-admin/models/SharedAdminOrder");
const sharedAdminRoutes = require("../../src/modules/shared-admin/sharedAdmin.routes");
const PIN = require("../../src/modules/shared-admin/contracts/uppointme-shared-admin/PIN.json");
const { UNBUILT_ROUTES } = require("./knownDriftAllowlist");
const {
  loadDereferencedSpec,
  createAjv,
  jsonResponseSchema,
  validateAgainstSchema,
  normalizeRolesForContract,
  normalizeOrderListBody,
  pickCustomerSummaryFields,
} = require("./openapiConformance.helpers");
const { ensureCustomerIdentityIndexes } = require("../../src/modules/shared-admin/customerIdentityNormalization");

jest.mock("../../src/shared/middleware/auth", () => {
  const jsonwebtoken = require("jsonwebtoken");
  return (req, _res, next) => {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) return next();
    try {
      const decoded = jsonwebtoken.verify(token, process.env.JWT_SECRET);
      req.user = { _id: decoded.id, id: decoded.id, role: decoded.role || "customer" };
    } catch (_err) {
      /* leave user unset */
    }
    next();
  };
});

const app = express();
app.use(express.json());
app.use("/api/admin", sharedAdminRoutes);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function tokenFor(userId) {
  return jwt.sign({ id: String(userId), role: "customer" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });
}

async function seedOrg(role = "account_admin") {
  const adminId = new mongoose.Types.ObjectId();
  const email = `admin.${nonce()}@example.test`;
  await User.create({
    _id: adminId,
    username: `admin_${nonce()}`,
    email,
    password: "synthetic-password",
    userKey: `uk_${nonce()}`,
    practiceId: `pid_${nonce()}`,
    role: "customer",
  });
  const account = await Account.create({
    name: "Workspace",
    createdBy: adminId,
    createdFromOwner: adminId,
  });
  await AccountMembership.create({
    account: account._id,
    user: adminId,
    email,
    role,
    status: "active",
  });
  return { userId: adminId, account, token: tokenFor(adminId) };
}

function apiPath(specPath, orgId) {
  return `/api/admin${specPath.replace("{orgId}", String(orgId))}`;
}

describe("shared-admin OpenAPI conformance (uppointme/shared-admin pin)", () => {
  const saved = {};
  let ajv;

  beforeAll(async () => {
    ajv = createAjv();
    await ensureCustomerIdentityIndexes();
  });

  beforeEach(() => {
    for (const key of [
      "ACCOUNT_TEAMS_ENABLED",
      "SHARED_ADMIN_API_ENABLED",
      "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED",
      "SHARED_ADMIN_ORDERS_MODULE_ENABLED",
      "SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED",
      "SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED",
      "SHARED_ADMIN_ACCOUNTING_V2_ENABLED",
    ]) {
      saved[key] = process.env[key];
    }
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "true";
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "false";
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("pins vendored specs at 2685333a", () => {
    expect(PIN.commit).toBe("2685333a8944ceea67d7a7403ad1a416800b7492");
    const root = path.join(
      __dirname,
      "../../src/modules/shared-admin/contracts/uppointme-shared-admin"
    );
    for (const rel of [
      "_common/common.yaml",
      "accounting/openapi.yaml",
      "audit-log/openapi.yaml",
      "customers/openapi.yaml",
      "orders/openapi.yaml",
      "users-roles/openapi.yaml",
      "overview/openapi.yaml",
    ]) {
      expect(fs.existsSync(path.join(root, rel))).toBe(true);
    }
  });

  it("validates bundled module specs parse", async () => {
    for (const mod of ["accounting", "customers", "orders", "users-roles", "overview"]) {
      const api = await loadDereferencedSpec(mod);
      expect(api.openapi).toMatch(/^3\.1\./);
      expect(api.paths).toBeDefined();
    }
  });

  describe("implemented routes", () => {
    it("GET accounting period-lock matches PeriodLock schema when unlocked", async () => {
      const accounting = await loadDereferencedSpec("accounting");
      const schema = jsonResponseSchema(
        accounting,
        "/orgs/{orgId}/accounting/period-lock",
        "get"
      );
      const { account, token } = await seedOrg();
      const res = await request(app)
        .get(apiPath("/orgs/{orgId}/accounting/period-lock", account._id))
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      validateAgainstSchema(ajv, schema, res.body, "GET period-lock");
      expect(res.body).toEqual({
        closedThrough: null,
        closedAt: null,
        closedBy: null,
      });
    });

    it("GET accounting period-lock includes closedAt and closedBy after close", async () => {
      const { account, token, userId } = await seedOrg();
      const closeDay = new Date();
      closeDay.setUTCDate(closeDay.getUTCDate() - 2);
      const closedThrough = closeDay.toISOString().slice(0, 10);
      const put = await request(app)
        .put(apiPath("/orgs/{orgId}/accounting/period-lock", account._id))
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", `close-${nonce()}`)
        .send({ closedThrough });
      expect(put.status).toBe(200);
      expect(put.body.closedThrough).toBe(closedThrough);
      expect(put.body.closedAt).toBeTruthy();
      expect(put.body.closedBy).toBe(String(userId));

      const accounting = await loadDereferencedSpec("accounting");
      const schema = jsonResponseSchema(
        accounting,
        "/orgs/{orgId}/accounting/period-lock",
        "get"
      );
      const get = await request(app)
        .get(apiPath("/orgs/{orgId}/accounting/period-lock", account._id))
        .set("Authorization", `Bearer ${token}`);
      validateAgainstSchema(ajv, schema, get.body, "GET period-lock after close");
    });

    it("GET roles matches RoleList after documented roles-field drift normalization", async () => {
      const usersRoles = await loadDereferencedSpec("users-roles");
      const schema = jsonResponseSchema(usersRoles, "/orgs/{orgId}/roles", "get");
      const { account, token } = await seedOrg();
      const res = await request(app)
        .get(apiPath("/orgs/{orgId}/roles", account._id))
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      validateAgainstSchema(
        ajv,
        schema,
        normalizeRolesForContract(res.body),
        "GET roles"
      );
    });

    it("customer create/list responses include contract summary fields", async () => {
      const customers = await loadDereferencedSpec("customers");
      const listSchema = jsonResponseSchema(customers, "/orgs/{orgId}/customers", "get");
      const summarySchema = customers.components.schemas.CustomerSummary;

      const { account, token } = await seedOrg();
      const idem = `cust-${nonce()}`;
      const create = await request(app)
        .post(apiPath("/orgs/{orgId}/customers", account._id))
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", idem)
        .send({
          name: "Alex Example",
          email: `alex.${nonce()}@example.test`,
          phone: "+14155550123",
        });
      expect(create.status).toBe(201);
      validateAgainstSchema(
        ajv,
        summarySchema,
        pickCustomerSummaryFields(create.body),
        "POST customers 201 summary fields"
      );
      expect(create.body.orderCount).toBe(0);
      expect(create.body.lastOrderAt).toBeNull();
      expect(create.body.archivedAt).toBeNull();
      expect(create.body.tags).toEqual([]);

      const list = await request(app)
        .get(apiPath("/orgs/{orgId}/customers", account._id))
        .set("Authorization", `Bearer ${token}`);
      expect(list.status).toBe(200);
      validateAgainstSchema(ajv, listSchema, list.body, "GET customers list envelope");
      expect(list.body.items.length).toBeGreaterThan(0);
      validateAgainstSchema(
        ajv,
        summarySchema,
        pickCustomerSummaryFields(list.body.items[0]),
        "GET customers item summary"
      );
    });

    it("GET orders list items match OrderSummary after orders-field drift normalization", async () => {
      const ordersSpec = await loadDereferencedSpec("orders");
      const listSchema = jsonResponseSchema(ordersSpec, "/orgs/{orgId}/orders", "get");
      const summarySchema = ordersSpec.components.schemas.OrderSummary;
      const { account, token } = await seedOrg();
      await SharedAdminOrder.create({
        org: account._id,
        orderNumber: "9001",
        status: "open",
        currency: "USD",
        lineItems: [
          { name: "Item", quantity: 1, unitPriceCents: 1000, lineTotalCents: 1000 },
        ],
        subtotalCents: 1000,
        totalCents: 1000,
        paymentStatus: "notPaid",
        customerEmail: "buyer@example.test",
      });
      const res = await request(app)
        .get(apiPath("/orgs/{orgId}/orders", account._id))
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      const normalized = normalizeOrderListBody(res.body);
      validateAgainstSchema(ajv, listSchema, normalized, "GET orders list");
      validateAgainstSchema(
        ajv,
        summarySchema,
        normalized.items[0],
        "GET orders OrderSummary"
      );
    });

    it("GET me/permissions matches PermissionList", async () => {
      const usersRoles = await loadDereferencedSpec("users-roles");
      const schema = jsonResponseSchema(
        usersRoles,
        "/orgs/{orgId}/me/permissions",
        "get"
      );
      const { account, token } = await seedOrg();
      const res = await request(app)
        .get(apiPath("/orgs/{orgId}/me/permissions", account._id))
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      validateAgainstSchema(ajv, schema, res.body, "GET me/permissions");
    });
  });

  describe("documented unbuilt routes", () => {
    it.each(UNBUILT_ROUTES)("returns 404 for $method $path", async ({ method, path: specPath }) => {
      const { account, token } = await seedOrg();
      const url = apiPath(specPath.replace("{orderId}", new mongoose.Types.ObjectId()), account._id);
      const res = await request(app)[method](url).set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(404);
    });
  });
});