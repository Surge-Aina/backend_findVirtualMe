const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminCustomer = require("../models/SharedAdminCustomer");
const SharedAdminIntegrationOutboxEvent = require("../models/SharedAdminIntegrationOutboxEvent");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const {
  ensureCustomerIdentityIndexes,
  dropCustomerIdentityIndexes,
} = require("../customerIdentityNormalization");
const SharedAdminCustomerIdentityLock = require("../models/SharedAdminCustomerIdentityLock");
const { emailLockKey } = require("../customerIdentityLocks");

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

  beforeAll(async () => {
    await ensureCustomerIdentityIndexes();
    const indexes = await SharedAdminCustomer.collection.indexes();
    const hasEmailUnique = indexes.some(
      (idx) => idx.name === "org_1_normalizedEmail_1" && idx.unique
    );
    if (!hasEmailUnique) {
      throw new Error("customer unique email index was not created");
    }
  });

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
    expect(create.body.orderCount).toBe(0);
    expect(create.body.lastOrderAt).toBeNull();
    expect(create.body.archivedAt).toBeNull();
    expect(create.body.tags).toEqual([]);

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

  it("returns 409 when create matches a legacy customer email", async () => {
    const { account, token } = await seedOrg();
    const email = `legacy.${nonce()}@example.test`;
    await SharedAdminCustomer.collection.insertOne({
      org: account._id,
      firstName: "Legacy",
      email,
      normalizedEmail: "",
      phone: "",
      phoneE164: "",
      status: "active",
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const dup = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-legacy-${nonce()}`)
      .send({ name: "New", email, phone: "+14155550888" });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("duplicate_customer");
  });

  const canonicalFilter = {
    $or: [{ duplicateOf: null }, { duplicateOf: { $exists: false } }],
  };

  async function parallelCreateTrials(parallelism, trials) {
    const { account, token } = await seedOrg();
    for (let t = 0; t < trials; t += 1) {
      const email = `parc${parallelism}.${nonce()}.${t}@example.test`;
      await SharedAdminCustomerIdentityLock.deleteMany({ org: account._id });
      const attempts = await Promise.all(
        Array.from({ length: parallelism }, (_, i) =>
          request(app)
            .post(`/api/admin/orgs/${account._id}/customers`)
            .set("Authorization", `Bearer ${token}`)
            .set("Idempotency-Key", `parc-${parallelism}-${nonce()}-${i}`)
            .send({ name: `P${i}`, email })
        )
      );
      const serverErrors = attempts.filter((res) => res.status >= 500);
      expect(serverErrors).toHaveLength(0);
      const created = attempts.filter((res) => res.status === 201);
      const dup = attempts.filter((res) => res.status === 409 && res.body.code === "duplicate_customer");
      expect(created.length + dup.length).toBe(parallelism);
      expect(created).toHaveLength(1);
      const rows = await SharedAdminCustomer.countDocuments({
        org: account._id,
        normalizedEmail: email,
        ...canonicalFilter,
      });
      expect(rows).toBe(1);
    }
  }

  it("parallel duplicate create keeps one row per email", async () => {
    const trials = Math.min(Math.max(parseInt(process.env.CUSTOMER_RACE_TRIALS || "20", 10) || 20, 1), 50);
    await parallelCreateTrials(4, trials);
  });

  it("parallel create stays safe when identity unique indexes are missing", async () => {
    const trials = Math.min(Math.max(parseInt(process.env.CUSTOMER_RACE_TRIALS || "20", 10) || 20, 1), 50);
    await dropCustomerIdentityIndexes();
    await parallelCreateTrials(4, trials);
    await parallelCreateTrials(8, trials);
    await ensureCustomerIdentityIndexes();
  });

  it("recreates quickly after delete when identity indexes are missing", async () => {
    await dropCustomerIdentityIndexes();
    const { account, token } = await seedOrg();
    const email = `delrec.${nonce()}@example.test`;
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "Once", email, phone: "+14155550901" });
    expect(created.status).toBe(201);
    const del = await request(app)
      .delete(`/api/admin/orgs/${account._id}/customers/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(del.status).toBe(204);
    const again = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "Twice", email, phone: "+14155550902" });
    expect(again.status).toBe(201);
    const locks = await SharedAdminCustomerIdentityLock.countDocuments({ org: account._id, lockKey: `email:${email}` });
    expect(locks).toBe(1);
    await ensureCustomerIdentityIndexes();
  }, 10000);

  it("recreates quickly after edit moves email away when indexes are missing", async () => {
    await dropCustomerIdentityIndexes();
    const { account, token } = await seedOrg();
    const email = `movrec.${nonce()}@example.test`;
    const other = `other.${nonce()}@example.test`;
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "Holder", email, phone: "+14155550903" });
    expect(created.status).toBe(201);
    const patched = await request(app)
      .patch(`/api/admin/orgs/${account._id}/customers/${created.body.id}`)
      .set("Authorization", `Bearer ${token}`)
      .set("If-Match", String(created.body.version))
      .send({ email: other });
    expect(patched.status).toBe(200);
    const again = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ name: "New", email, phone: "+14155550904" });
    expect(again.status).toBe(201);
    expect(again.status).toBeLessThan(500);
    const rows = await SharedAdminCustomer.countDocuments({
      org: account._id,
      normalizedEmail: email,
      ...canonicalFilter,
    });
    expect(rows).toBe(1);
    await ensureCustomerIdentityIndexes();
  }, 10000);

  it("parallel edit vs create on same email keeps one row when indexes are missing", async () => {
    const trials = 20;
    await dropCustomerIdentityIndexes();
    const { account, token } = await seedOrg();
    for (let t = 0; t < trials; t += 1) {
      const email = `editcreate.${nonce()}.${t}@example.test`;
      const seed = await request(app)
        .post(`/api/admin/orgs/${account._id}/customers`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", `seed-${nonce()}`)
        .send({
          name: "Seed",
          email: `seed.${nonce()}.${t}@example.test`,
          phone: `+1415555${String(1000 + t).padStart(4, "0")}`,
        });
      expect(seed.status).toBe(201);
      const attempts = await Promise.all([
        request(app)
          .patch(`/api/admin/orgs/${account._id}/customers/${seed.body.id}`)
          .set("Authorization", `Bearer ${token}`)
          .set("If-Match", String(seed.body.version))
          .send({ email }),
        request(app)
          .post(`/api/admin/orgs/${account._id}/customers`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", `race-${nonce()}`)
          .send({
            name: "Race",
            email,
            phone: `+1415556${String(1000 + t).padStart(4, "0")}`,
          }),
      ]);
      const serverErrors = attempts.filter((res) => res.status >= 500);
      expect(serverErrors).toHaveLength(0);
      const rows = await SharedAdminCustomer.countDocuments({
        org: account._id,
        normalizedEmail: email,
        ...canonicalFilter,
      });
      expect(rows).toBe(1);
    }
    await ensureCustomerIdentityIndexes();
  }, 60000);

  async function plantStaleEmailLock(orgId, email) {
    await SharedAdminCustomerIdentityLock.create({
      org: orgId,
      lockKey: emailLockKey(email.trim().toLowerCase()),
      customerId: new mongoose.Types.ObjectId(),
    });
  }

  async function expectCreateSucceedsFast(account, token, email, phone) {
    const started = Date.now();
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `stale-${nonce()}`)
      .send({ name: "Reclaim", email, phone });
    expect(res.status).toBe(201);
    expect(res.status).toBeLessThan(500);
    expect(Date.now() - started).toBeLessThan(1000);
    return res;
  }

  it("reclaims a planted stale identity lock quickly with unique indexes", async () => {
    const { account, token } = await seedOrg();
    const email = `staleidx.${nonce()}@example.test`;
    await plantStaleEmailLock(account._id, email);
    await expectCreateSucceedsFast(account, token, email, "+14155552001");
  });

  it("reclaims a planted stale identity lock quickly without unique indexes", async () => {
    await dropCustomerIdentityIndexes();
    const { account, token } = await seedOrg();
    const email = `staleno.${nonce()}@example.test`;
    await plantStaleEmailLock(account._id, email);
    await expectCreateSucceedsFast(account, token, email, "+14155552002");
    await ensureCustomerIdentityIndexes();
  });

  it("parallel create against a planted stale lock keeps one row", async () => {
    await dropCustomerIdentityIndexes();
    const { account, token } = await seedOrg();
    const email = `stalepar.${nonce()}@example.test`;
    await plantStaleEmailLock(account._id, email);
    const attempts = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        request(app)
          .post(`/api/admin/orgs/${account._id}/customers`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", `stale-par-${nonce()}-${i}`)
          .send({ name: `P${i}`, email })
      )
    );
    expect(attempts.every((res) => res.status < 500)).toBe(true);
    const created = attempts.filter((res) => res.status === 201);
    const dup = attempts.filter((res) => res.status === 409 && res.body.code === "duplicate_customer");
    expect(created).toHaveLength(1);
    expect(created.length + dup.length).toBe(4);
    const rows = await SharedAdminCustomer.countDocuments({
      org: account._id,
      normalizedEmail: email,
      ...canonicalFilter,
    });
    expect(rows).toBe(1);
    await ensureCustomerIdentityIndexes();
  }, 10000);

  it("returns 422 when search q is not email or phone", async () => {
    const { account, token } = await seedOrg();
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers/search`)
      .set("Authorization", `Bearer ${token}`)
      .send({ q: "Acme Corp" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("unprocessable_entity");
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
    await SharedAdminIntegrationOutboxEvent.deleteMany({ org: account._id });

    const patch = await request(app)
      .patch(`/api/admin/orgs/${account._id}/customers/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .set("If-Match", "1")
      .send({ company: create.body.company });
    expect(patch.status).toBe(200);
    expect(patch.body.version).toBe(1);
    expect(await SharedAdminIntegrationOutboxEvent.countDocuments({ org: account._id })).toBe(0);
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
    const events = await SharedAdminIntegrationOutboxEvent.find({ org: account._id }).lean();
    expect(events).toHaveLength(1);
    expect(events[0].eventType).toBe("customer.created");
    expect(events[0].envelope.data).toMatchObject({
      status: "active",
      version: 1,
      changed: [],
    });
    expect(Object.keys(events[0].envelope.data).sort()).toEqual(
      ["changed", "customerEventId", "customerId", "status", "version"].sort()
    );
  });
});