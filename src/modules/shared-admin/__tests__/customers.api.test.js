const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminCustomer = require("../models/SharedAdminCustomer");
const SharedAdminCustomerEvent = require("../models/SharedAdminCustomerEvent");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const sharedAdminRoutes = require("../sharedAdmin.routes");

jest.mock("../../../shared/middleware/auth", () => {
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

const customerPayload = {
  name: "Jane Doe",
  email: "jane.doe@example.test",
  phone: "+14155550100",
  company: "North Studio",
  notes: "VIP",
};

describe("shared-admin customers API", () => {
  const saved = {};

  beforeEach(() => {
    saved.teams = process.env.ACCOUNT_TEAMS_ENABLED;
    saved.shared = process.env.SHARED_ADMIN_API_ENABLED;
    saved.customers = process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED;
    saved.orders = process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED;
    saved.integrations = process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "false";
  });

  afterAll(() => {
    for (const [key, envKey] of [
      ["teams", "ACCOUNT_TEAMS_ENABLED"],
      ["shared", "SHARED_ADMIN_API_ENABLED"],
      ["customers", "SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED"],
      ["orders", "SHARED_ADMIN_ORDERS_MODULE_ENABLED"],
      ["integrations", "SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED"],
    ]) {
      if (saved[key] === undefined) delete process.env[envKey];
      else process.env[envKey] = saved[key];
    }
  });

  it("returns 503 when customers module flag is off", async () => {
    process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = "false";
    const { account, token } = await seedOrg();
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("module_disabled");
  });

  it("requires Idempotency-Key on create", async () => {
    const { account, token } = await seedOrg();
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .send(customerPayload);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("idempotency_key_required");
  });

  it("creates, searches by exact email, patches with If-Match, and deletes", async () => {
    const { account, token } = await seedOrg();
    const idem = `idem-${nonce()}`;
    const create = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send(customerPayload);
    expect(create.status).toBe(201);
    expect(create.body.version).toBe(1);

    const search = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers/search`)
      .set("Authorization", `Bearer ${token}`)
      .send({ q: "jane.doe@example.test" });
    expect(search.status).toBe(200);
    expect(search.body.items).toHaveLength(1);

    const id = create.body.id;
    const patch = await request(app)
      .patch(`/api/admin/orgs/${account._id}/customers/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .set("If-Match", "1")
      .send({ company: "North Studio LLC" });
    expect(patch.status).toBe(200);
    expect(patch.body.company).toBe("North Studio LLC");
    expect(patch.body.version).toBe(2);

    const del = await request(app)
      .delete(`/api/admin/orgs/${account._id}/customers/${id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(del.status).toBe(204);
  });

  it("returns duplicate_customer without PII values", async () => {
    const { account, token } = await seedOrg();
    await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-a-${nonce()}`)
      .send(customerPayload);

    const dup = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-b-${nonce()}`)
      .send({ ...customerPayload, name: "Other" });

    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("duplicate_customer");
    expect(dup.body.existingCustomerId).toMatch(/^[a-f0-9]{24}$/i);
    expect(dup.body.matchedField).toBe("email");
    const bodyText = JSON.stringify(dup.body);
    expect(bodyText).not.toContain("jane.doe@example.test");
    expect(bodyText).not.toContain("@example.test");
  });

  it("race on duplicate email yields one 201 and one 409", async () => {
    const { account, token } = await seedOrg();
    const email = `race.${nonce()}@example.test`;
    const attempts = await Promise.all(
      [1, 2].map((n) =>
        request(app)
          .post(`/api/admin/orgs/${account._id}/customers`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", `race-${nonce()}-${n}`)
          .send({
            name: "Race",
            email,
          })
      )
    );
    const created = attempts.filter((res) => res.status === 201);
    const dup = attempts.filter((res) => res.status === 409 && res.body.code === "duplicate_customer");
    expect(created).toHaveLength(1);
    expect(dup).toHaveLength(1);
  });

  it("rejects delete for non-account_admin and when orders exist", async () => {
    const editorSeed = await seedOrg("editor");
    const create = await request(app)
      .post(`/api/admin/orgs/${editorSeed.account._id}/customers`)
      .set("Authorization", `Bearer ${editorSeed.token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({
        name: "Ed",
        email: `ed.${nonce()}@example.test`,
        phone: "+14155550300",
      });
    const customerId = create.body.id;

    const forbidden = await request(app)
      .delete(`/api/admin/orgs/${editorSeed.account._id}/customers/${customerId}`)
      .set("Authorization", `Bearer ${editorSeed.token}`);
    expect(forbidden.status).toBe(403);

    const admin = await seedOrg("account_admin");
    const created = await request(app)
      .post(`/api/admin/orgs/${admin.account._id}/customers`)
      .set("Authorization", `Bearer ${admin.token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({
        name: "Buyer",
        email: `buyer.${nonce()}@example.test`,
        phone: "+14155550400",
      });
    await SharedAdminOrder.create({
      org: admin.account._id,
      orderNumber: `O-${nonce()}`,
      status: "open",
      currency: "USD",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 1000, lineTotalCents: 1000 }],
      subtotalCents: 1000,
      taxCents: 0,
      totalCents: 1000,
      customerId: created.body.id,
      customerEmail: created.body.email,
    });

    const blocked = await request(app)
      .delete(`/api/admin/orgs/${admin.account._id}/customers/${created.body.id}`)
      .set("Authorization", `Bearer ${admin.token}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("customer_has_orders");
  });

  it("links orders on order save when customers module is on", async () => {
    const { account, token } = await seedOrg();
    const email = `link.${nonce()}@example.test`;
    const create = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "Link", email, phone: "+14155550500" });
    expect(create.status).toBe(201);
    const storedCustomer = await SharedAdminCustomer.findById(create.body.id).lean();
    expect(storedCustomer?.normalizedEmail).toBe(email);

    const order = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `O-${nonce()}`,
      status: "open",
      currency: "USD",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 500, lineTotalCents: 500 }],
      subtotalCents: 500,
      taxCents: 0,
      totalCents: 500,
      customerEmail: email,
      customerFirstName: "Snapshot",
    });
    const linked = await SharedAdminOrder.findById(order._id).lean();
    expect(String(linked.customerId)).toBe(create.body.id);
    expect(linked.customerFirstName).toBe("Snapshot");
  });

  it("archives and unarchives via POST routes; archived rows are not patchable", async () => {
    const { account, token } = await seedOrg();
    const create = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "Archive", email: `arch.${nonce()}@example.test`, phone: "+14155550600" });
    expect(create.status).toBe(201);
    const id = create.body.id;

    const archive = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers/${id}/archive`)
      .set("Authorization", `Bearer ${token}`);
    expect(archive.status).toBe(200);
    expect(archive.body.status).toBe("archived");

    const archiveAgain = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers/${id}/archive`)
      .set("Authorization", `Bearer ${token}`);
    expect(archiveAgain.status).toBe(200);
    expect(archiveAgain.body.status).toBe("archived");

    const blocked = await request(app)
      .patch(`/api/admin/orgs/${account._id}/customers/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .set("If-Match", String(archive.body.version))
      .send({ company: "Nope" });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("customer_archived");

    const unarchive = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers/${id}/unarchive`)
      .set("Authorization", `Bearer ${token}`);
    expect(unarchive.status).toBe(200);
    expect(unarchive.body.status).toBe("active");
  });

  it("no-op PATCH does not bump version or write events", async () => {
    const { account, token } = await seedOrg();
    const create = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "Noop", email: `noop.${nonce()}@example.test`, phone: "+14155550700" });
    const id = create.body.id;
    await SharedAdminCustomerEvent.deleteMany({ customerId: id });

    const patch = await request(app)
      .patch(`/api/admin/orgs/${account._id}/customers/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .set("If-Match", "1")
      .send({ company: create.body.company });
    expect(patch.status).toBe(200);
    expect(patch.body.version).toBe(1);
    expect(await SharedAdminCustomerEvent.countDocuments({ customerId: id })).toBe(0);
  });

  it("returns 422 when create omits email and phone", async () => {
    const { account, token } = await seedOrg();
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "No contact" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("unprocessable_entity");
  });

  it("writes integration events only when integrations flag is on", async () => {
    const { account, token } = await seedOrg();
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "true";
    const create = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({
        name: "Ev",
        email: `ev.${nonce()}@example.test`,
        phone: "+14155550600",
      });
    expect(create.status).toBe(201);
    const events = await SharedAdminCustomerEvent.find({ org: account._id }).lean();
    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe("customer.created");
    expect(events[0].payload).toMatchObject({
      status: "active",
      version: 1,
      changed: [],
    });
    expect(Object.keys(events[0].payload).sort()).toEqual(
      ["changed", "customerEventId", "customerId", "status", "version"].sort()
    );
  });
});