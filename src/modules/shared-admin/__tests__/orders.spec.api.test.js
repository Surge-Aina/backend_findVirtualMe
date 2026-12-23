const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const SharedAdminCustomer = require("../models/SharedAdminCustomer");
const SharedAdminIntegrationOutboxEvent = require("../models/SharedAdminIntegrationOutboxEvent");
const SharedAdminOrderNote = require("../models/SharedAdminOrderNote");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const { redactPiiForLog } = require("../sharedAdminPii");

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

async function waitForOutboxEvents(filter, { expectedLength = 1, timeoutMs = 10000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const events = await SharedAdminIntegrationOutboxEvent.find(filter).lean();
    if (events.length >= expectedLength) {
      return events;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return SharedAdminIntegrationOutboxEvent.find(filter).lean();
}

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function tokenFor(userId) {
  return jwt.sign({ id: String(userId), role: "customer" }, process.env.JWT_SECRET, {
    expiresIn: "1h",
  });
}

async function seedOrgWithRole(role) {
  const userId = new mongoose.Types.ObjectId();
  const email = `${role}.${nonce()}@example.test`;
  await User.create({
    _id: userId,
    username: `${role}_${nonce()}`,
    email,
    password: "synthetic-password",
    userKey: `uk_${nonce()}`,
    practiceId: `pid_${nonce()}`,
    role: "customer",
  });
  const account = await Account.create({
    name: "Workspace",
    createdBy: userId,
    createdFromOwner: userId,
  });
  await AccountMembership.create({
    account: account._id,
    user: userId,
    email,
    role,
    status: "active",
  });
  return { userId, account, token: tokenFor(userId) };
}

function sampleCreateBody(overrides = {}) {
  return {
    currency: "USD",
    status: "draft",
    items: [{ title: "Widget", quantity: 2, unitPrice: 2500 }],
    taxTotal: 100,
    shippingTotal: 0,
    discountTotal: 0,
    ...overrides,
  };
}

describe("shared-admin orders spec gaps API", () => {
  const saved = {};

  beforeEach(() => {
    saved.teams = process.env.ACCOUNT_TEAMS_ENABLED;
    saved.shared = process.env.SHARED_ADMIN_API_ENABLED;
    saved.orders = process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED;
    saved.accounting = process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;
    saved.integrations = process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "false";
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "false";
  });

  afterEach(() => {
    for (const [key, envKey] of [
      ["teams", "ACCOUNT_TEAMS_ENABLED"],
      ["shared", "SHARED_ADMIN_API_ENABLED"],
      ["orders", "SHARED_ADMIN_ORDERS_MODULE_ENABLED"],
      ["accounting", "SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED"],
      ["integrations", "SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED"],
    ]) {
      if (saved[key] === undefined) delete process.env[envKey];
      else process.env[envKey] = saved[key];
    }
  });

  it("returns 503 module_disabled on new routes when orders flag is off", async () => {
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "false";
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: "9001",
      status: "open",
      currency: "USD",
      lineItems: [{ name: "A", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    expect(
      (await request(app).post(`/api/admin/orgs/${account._id}/orders`).set("Authorization", `Bearer ${token}`).send(sampleCreateBody())).body
        .code
    ).toBe("module_disabled");
    expect(
      (
        await request(app)
          .post(`/api/admin/orgs/${account._id}/orders/${order._id}/cancel`)
          .set("Authorization", `Bearer ${token}`)
      ).body.code
    ).toBe("module_disabled");
    expect(
      (
        await request(app)
          .get(`/api/admin/orgs/${account._id}/orders/${order._id}/notes`)
          .set("Authorization", `Bearer ${token}`)
      ).body.code
    ).toBe("module_disabled");
  });

  it("createOrder returns spec totals and supports idempotent replay", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const idem = `create-${nonce()}`;
    const res1 = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send(sampleCreateBody());
    expect(res1.status).toBe(201);
    expect(res1.body.totals).toMatchObject({
      subtotal: 5000,
      discountTotal: 0,
      taxTotal: 100,
      shippingTotal: 0,
      total: 5100,
      paidTotal: 0,
      refundedTotal: 0,
      refundableAmount: 0,
    });
    expect(res1.body.status).toBe("draft");
    const res2 = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send(sampleCreateBody());
    expect(res2.status).toBe(201);
    expect(res2.body.id).toBe(res1.body.id);
    const conflict = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send(sampleCreateBody({ currency: "EUR" }));
    expect(conflict.status).toBe(422);
    expect(conflict.body.code).toBe("idempotency_key_reused");
  });

  it("createOrder validates customerId tenant and sets openedAt for open status", async () => {
    const orgA = await seedOrgWithRole("account_admin");
    const orgB = await seedOrgWithRole("account_admin");
    const customer = await SharedAdminCustomer.create({
      org: orgB.account._id,
      firstName: "Pat",
      lastName: "Lee",
      email: `pat.${nonce()}@example.test`,
      status: "active",
      version: 1,
    });
    const cross = await request(app)
      .post(`/api/admin/orgs/${orgA.account._id}/orders`)
      .set("Authorization", `Bearer ${orgA.token}`)
      .send(sampleCreateBody({ customerId: String(customer._id), status: "open" }));
    expect(cross.status).toBe(404);
    expect(cross.body.title).toBe("Customer not found");

    const ok = await request(app)
      .post(`/api/admin/orgs/${orgA.account._id}/orders`)
      .set("Authorization", `Bearer ${orgA.token}`)
      .send(
        sampleCreateBody({
          status: "open",
          customerId: null,
        })
      );
    expect(ok.status).toBe(201);
    expect(ok.body.openedAt).toBeTruthy();
  });

  it("enforces permissions for admin, editor, and viewer", async () => {
    const admin = await seedOrgWithRole("account_admin");
    const editorId = new mongoose.Types.ObjectId();
    const viewerId = new mongoose.Types.ObjectId();
    const editorEmail = `editor.${nonce()}@example.test`;
    const viewerEmail = `viewer.${nonce()}@example.test`;
    await User.create({
      _id: editorId,
      username: `ed_${nonce()}`,
      email: editorEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    await User.create({
      _id: viewerId,
      username: `vw_${nonce()}`,
      email: viewerEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    await AccountMembership.create({
      account: admin.account._id,
      user: editorId,
      email: editorEmail,
      role: "editor",
      status: "active",
    });
    await AccountMembership.create({
      account: admin.account._id,
      user: viewerId,
      email: viewerEmail,
      role: "viewer",
      status: "active",
    });
    const orgId = admin.account._id;
    const editorToken = tokenFor(editorId);
    const viewerToken = tokenFor(viewerId);

    expect(
      (
        await request(app)
          .post(`/api/admin/orgs/${orgId}/orders`)
          .set("Authorization", `Bearer ${viewerToken}`)
          .send(sampleCreateBody())
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .post(`/api/admin/orgs/${orgId}/orders`)
          .set("Authorization", `Bearer ${editorToken}`)
          .send(sampleCreateBody())
      ).status
    ).toBe(201);

    const openOrder = await request(app)
      .post(`/api/admin/orgs/${orgId}/orders`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send(sampleCreateBody({ status: "open" }));
    expect(openOrder.status).toBe(201);

    expect(
      (
        await request(app)
          .post(`/api/admin/orgs/${orgId}/orders/${openOrder.body.id}/cancel`)
          .set("Authorization", `Bearer ${editorToken}`)
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .post(`/api/admin/orgs/${orgId}/orders/${openOrder.body.id}/cancel`)
          .set("Authorization", `Bearer ${admin.token}`)
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .get(`/api/admin/orgs/${orgId}/orders/${openOrder.body.id}/notes`)
          .set("Authorization", `Bearer ${viewerToken}`)
      ).status
    ).toBe(200);

    expect(
      (
        await request(app)
          .post(`/api/admin/orgs/${orgId}/orders/${openOrder.body.id}/notes`)
          .set("Authorization", `Bearer ${viewerToken}`)
          .send({ body: "read-only attempt" })
      ).status
    ).toBe(403);
  });

  it("cancelOrder respects period lock and is idempotent; notes bypass period lock", async () => {
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
    const { account, token } = await seedOrgWithRole("account_admin");
    const closedDay = new Date();
    closedDay.setUTCDate(closedDay.getUTCDate() - 2);
    const closedThrough = closedDay.toISOString().slice(0, 10);
    await request(app)
      .put(`/api/admin/orgs/${account._id}/accounting/period-lock`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `close-${nonce()}`)
      .send({ closedThrough });

    const draft = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .send(sampleCreateBody({ status: "draft" }));
    const orderId = draft.body.id;
    await SharedAdminOrder.updateOne(
      { _id: orderId },
      {
        $set: {
          status: "open",
          openedAt: new Date(closedDay.getTime() - 86400000),
        },
      }
    );

    const blockedCancel = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderId}/cancel`)
      .set("Authorization", `Bearer ${token}`);
    expect(blockedCancel.status).toBe(409);
    expect(blockedCancel.body.code).toBe("period_closed");

    const note = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderId}/notes`)
      .set("Authorization", `Bearer ${token}`)
      .send({ body: "Allowed during closed period" });
    expect(note.status).toBe(201);

    await SharedAdminOrder.updateOne(
      { _id: orderId },
      { $set: { openedAt: new Date() } }
    );
    const cancelled = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderId}/cancel`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe("cancelled");
    expect(cancelled.body.cancelledAt).toBeTruthy();
    const again = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderId}/cancel`)
      .set("Authorization", `Bearer ${token}`);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(orderId);

    const notes = await request(app)
      .get(`/api/admin/orgs/${account._id}/orders/${orderId}/notes`)
      .set("Authorization", `Bearer ${token}`);
    expect(notes.status).toBe(200);
    expect(notes.body.items).toHaveLength(1);
  });

  it("emits order.created and order.cancelled without PII when integrations flag is on", async () => {
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "true";
    const { account, token } = await seedOrgWithRole("account_admin");
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .send(
        sampleCreateBody({
          status: "open",
          customerId: null,
        })
      );
    const createEvents = await waitForOutboxEvents({
      org: account._id,
      eventType: "order.created",
    });
    expect(createEvents).toHaveLength(1);
    expect(createEvents[0].envelope.data.customerId).toBeNull();
    expect(JSON.stringify(createEvents[0].envelope.data)).not.toMatch(/@example\.test/);
    const redacted = redactPiiForLog({ payload: createEvents[0].envelope.data });
    expect(redacted.payload).toBeDefined();

    await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${created.body.id}/cancel`)
      .set("Authorization", `Bearer ${token}`);
    const cancelEvents = await waitForOutboxEvents({
      org: account._id,
      eventType: "order.cancelled",
    });
    expect(cancelEvents).toHaveLength(1);
    expect(cancelEvents[0].envelope.data.totals.total).toBe(created.body.totals.total);
  });

  it("paginates order notes with cursor", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .send(sampleCreateBody());
    const orderId = created.body.id;
    for (let i = 0; i < 3; i += 1) {
      await SharedAdminOrderNote.create({
        org: account._id,
        orderId,
        body: `Note ${i}`,
        createdBy: null,
      });
    }
    const page1 = await request(app)
      .get(`/api/admin/orgs/${account._id}/orders/${orderId}/notes?limit=2`)
      .set("Authorization", `Bearer ${token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await request(app)
      .get(
        `/api/admin/orgs/${account._id}/orders/${orderId}/notes?limit=2&cursor=${encodeURIComponent(
          page1.body.nextCursor
        )}`
      )
      .set("Authorization", `Bearer ${token}`);
    expect(page2.body.items.length).toBeGreaterThanOrEqual(1);
  });

  it("accepts a 200-character Idempotency-Key and rejects 256 characters before create", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const beforeCount = await SharedAdminOrder.countDocuments({ org: account._id });
    const okKey = `k-${"a".repeat(198)}`;
    expect(okKey.length).toBe(200);
    const ok = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", okKey)
      .send(sampleCreateBody());
    expect(ok.status).toBe(201);

    const tooLong = `k-${"b".repeat(254)}`;
    expect(tooLong.length).toBe(256);
    const bad = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", tooLong)
      .send(sampleCreateBody());
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe("unprocessable_entity");
    const afterCount = await SharedAdminOrder.countDocuments({ org: account._id });
    expect(afterCount).toBe(beforeCount + 1);
  });

  it("persists guest customer snapshot, shippingAddress, and metadata on create", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .send(
        sampleCreateBody({
          customer: {
            name: "Guest Pat Example",
            email: `guest.${nonce()}@example.test`,
            phone: "+14155550100",
          },
          shippingAddress: {
            line1: "123 Example St",
            city: "Exampleville",
            state: "CA",
            postalCode: "94000",
            country: "US",
          },
          metadata: { channel: "manual", campaign: "winter" },
        })
      );
    expect(res.status).toBe(201);
    expect(res.body.customer).toMatchObject({
      customerId: null,
      name: "Guest Pat Example",
    });
    expect(res.body.customer.email).toMatch(/@example\.test$/);
    expect(res.body.shippingAddress.line1).toBe("123 Example St");
    expect(res.body.metadata).toEqual({ channel: "manual", campaign: "winter" });
  });

  it("creates six concurrent orders without Idempotency-Key without 500s", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const before = await SharedAdminOrder.countDocuments({ org: account._id });
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app)
          .post(`/api/admin/orgs/${account._id}/orders`)
          .set("Authorization", `Bearer ${token}`)
          .send(sampleCreateBody({ items: [{ title: "Race line", quantity: 1, unitPrice: 100 }] }))
      )
    );
    const serverErrors = attempts.filter((res) => res.status >= 500);
    expect(serverErrors).toHaveLength(0);
    expect(attempts.every((res) => res.status === 201)).toBe(true);
    const orderNumbers = attempts.map((res) => res.body.orderNumber);
    expect(new Set(orderNumbers).size).toBe(6);
    const after = await SharedAdminOrder.countDocuments({ org: account._id });
    expect(after).toBe(before + 6);
  });

  it("creates one order for five concurrent requests sharing an Idempotency-Key", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const idem = `race-create-${nonce()}`;
    const body = sampleCreateBody({ items: [{ title: "Shared", quantity: 1, unitPrice: 900 }] });
    const before = await SharedAdminOrder.countDocuments({ org: account._id });
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/admin/orgs/${account._id}/orders`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", idem)
          .send(body)
      )
    );
    const serverErrors = attempts.filter((res) => res.status >= 500);
    expect(serverErrors).toHaveLength(0);
    expect(attempts.every((res) => res.status === 201)).toBe(true);
    const ids = attempts.map((res) => res.body.id);
    expect(new Set(ids).size).toBe(1);
    const after = await SharedAdminOrder.countDocuments({ org: account._id });
    expect(after).toBe(before + 1);
  });

  it("rejects non-string note bodies and long notes accurately", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`)
      .send(sampleCreateBody());
    const badType = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${created.body.id}/notes`)
      .set("Authorization", `Bearer ${token}`)
      .send({ body: 42 });
    expect(badType.status).toBe(422);
    const tooLong = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${created.body.id}/notes`)
      .set("Authorization", `Bearer ${token}`)
      .send({ body: "x".repeat(2001) });
    expect(tooLong.status).toBe(422);
    expect(tooLong.body.detail).toMatch(/2000/);
  });
});