const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const {
  SharedAdminOrderCompleteIdempotency,
} = require("../models/SharedAdminOrderCompleteIdempotency");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const { redactPiiForLog } = require("../sharedAdminPii");
const ordersService = require("../orders.service");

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

describe("shared-admin orders API", () => {
  const savedShared = process.env.SHARED_ADMIN_API_ENABLED;
  const savedOrders = process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED;
  const savedTeams = process.env.ACCOUNT_TEAMS_ENABLED;

  beforeEach(() => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
  });

  afterAll(() => {
    if (savedShared === undefined) delete process.env.SHARED_ADMIN_API_ENABLED;
    else process.env.SHARED_ADMIN_API_ENABLED = savedShared;
    if (savedOrders === undefined) delete process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = savedOrders;
    if (savedTeams === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = savedTeams;
  });

  it("returns 503 when orders module flag is off", async () => {
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "false";
    const { account, token } = await seedOrgWithRole("account_admin");
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("module_disabled");
  });

  it("lists and searches without exposing searchTokens", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "open",
      lineItems: [{ name: "Service visit", quantity: 1, unitPriceCents: 12000, lineTotalCents: 12000 }],
      subtotalCents: 12000,
      taxCents: 960,
      totalCents: 12960,
      customerFirstName: "Jane",
      customerLastName: "Doe",
      customerEmail: "jane.doe@example.test",
      customerPhone: "555-0100",
    });

    const list = await request(app)
      .get(`/api/admin/orgs/${account._id}/orders?status=open`)
      .set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].searchTokens).toBeUndefined();

    const search = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/search`)
      .set("Authorization", `Bearer ${token}`)
      .send({ q: "jane.doe@example.test" });
    expect(search.status).toBe(200);
    expect(search.body.items[0].customerEmail).toBe("jane.doe@example.test");
    expect(search.body.items[0].searchTokens).toBeUndefined();

    const raw = await SharedAdminOrder.findOne({ org: account._id }).select("+searchTokens").lean();
    expect(raw.searchTokens.length).toBeGreaterThan(0);
    const redacted = redactPiiForLog({ order: { searchTokens: raw.searchTokens } });
    expect(redacted.order.searchTokens).toBe("[redacted]");
  });

  it("completes only from open and replays with Idempotency-Key", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "open",
      lineItems: [{ name: "Service visit", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const idemKey = `complete-${nonce()}`;

    const complete = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idemKey);
    expect(complete.status).toBe(200);
    expect(complete.body.status).toBe("completed");

    const replay = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idemKey);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(complete.body);

    const noKeyRetry = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/complete`)
      .set("Authorization", `Bearer ${token}`);
    expect(noKeyRetry.status).toBe(409);
    expect(noKeyRetry.body.code).toBe("illegal_transition");
  });

  it("rejects complete from draft, cancelled, and wrong idempotency key on completed", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const draft = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "draft",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const draftFail = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${draft._id}/complete`)
      .set("Authorization", `Bearer ${token}`);
    expect(draftFail.status).toBe(409);
    expect(draftFail.body.code).toBe("illegal_transition");

    const cancelled = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "cancelled",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const cancelledFail = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${cancelled._id}/complete`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelledFail.status).toBe(409);
    expect(cancelledFail.body.code).toBe("illegal_transition");

    const completed = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "completed",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const wrongKey = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${completed._id}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", "other-key");
    expect(wrongKey.status).toBe(409);
    expect(wrongKey.body.code).toBe("illegal_transition");
  });

  it("returns illegal_transition for PATCH on terminal orders including completed→completed", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const completed = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "completed",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const patchCompleted = await request(app)
      .patch(`/api/admin/orgs/${account._id}/orders/${completed._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "completed" });
    expect(patchCompleted.status).toBe(409);
    expect(patchCompleted.body.code).toBe("illegal_transition");

    const cancelled = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "cancelled",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const patchCancelled = await request(app)
      .patch(`/api/admin/orgs/${account._id}/orders/${cancelled._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "open" });
    expect(patchCancelled.status).toBe(409);
    expect(patchCancelled.body.code).toBe("illegal_transition");
  });

  it("returns idempotency_key_reused when the same key completes a different order", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const orderA = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-A-${nonce()}`,
      status: "open",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const orderB = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-B-${nonce()}`,
      status: "open",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 200, lineTotalCents: 200 }],
      subtotalCents: 200,
      totalCents: 200,
    });
    const idemKey = `shared-complete-${nonce()}`;

    const first = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderA._id}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idemKey);
    expect(first.status).toBe(200);

    const second = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderB._id}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idemKey);
    expect(second.status).toBe(422);
    expect(second.body.code).toBe("idempotency_key_reused");

    const stored = await SharedAdminOrderCompleteIdempotency.findOne({
      org: account._id,
      idempotencyKey: idemKey,
    }).lean();
    expect(String(stored.orderId)).toBe(String(orderA._id));
    const orderBAfter = await SharedAdminOrder.findById(orderB._id).lean();
    expect(orderBAfter.status).toBe("open");
  });

  it("patches draft to open, blocks terminal PATCH, and restricts cancel to admins", async () => {
    const { account: adminAccount, token: adminToken } = await seedOrgWithRole("account_admin");
    const { account: editorAccount, token: editorToken } = await seedOrgWithRole("editor");

    const openOrder = await SharedAdminOrder.create({
      org: adminAccount._id,
      orderNumber: `ORD-${nonce()}`,
      status: "draft",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const toOpen = await request(app)
      .patch(`/api/admin/orgs/${adminAccount._id}/orders/${openOrder._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "open" });
    expect(toOpen.status).toBe(200);
    expect(toOpen.body.status).toBe("open");
    const afterOpen = await SharedAdminOrder.findById(openOrder._id).lean();
    expect(afterOpen.openedAt).toBeInstanceOf(Date);
    expect(afterOpen.timestampsDerived).not.toBe(true);

    const editorOpen = await SharedAdminOrder.create({
      org: editorAccount._id,
      orderNumber: `ORD-${nonce()}`,
      status: "open",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const editorCancel = await request(app)
      .patch(`/api/admin/orgs/${editorAccount._id}/orders/${editorOpen._id}`)
      .set("Authorization", `Bearer ${editorToken}`)
      .send({ status: "cancelled" });
    expect(editorCancel.status).toBe(403);

    const adminCancel = await request(app)
      .patch(`/api/admin/orgs/${adminAccount._id}/orders/${openOrder._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "cancelled" });
    expect(adminCancel.status).toBe(200);
    expect(adminCancel.body.status).toBe("cancelled");
    const afterCancel = await SharedAdminOrder.findById(openOrder._id).lean();
    expect(afterCancel.cancelledAt).toBeInstanceOf(Date);
    expect(afterCancel.openedAt).toBeInstanceOf(Date);
    const {
      chargeOccurredAt,
      buildChargeEntry,
      buildCancellationEntry,
    } = require("../accounting/accounting.ledger");
    expect(chargeOccurredAt(afterCancel).getTime()).toBe(afterCancel.openedAt.getTime());
    const charge = buildChargeEntry(afterCancel);
    expect(charge.occurredAt.getTime()).toBe(afterCancel.openedAt.getTime());
    const cancellation = buildCancellationEntry(afterCancel);
    expect(cancellation).toBeTruthy();
    expect(cancellation.occurredAt.getTime()).toBe(afterCancel.cancelledAt.getTime());

    const reopenCancelled = await request(app)
      .patch(`/api/admin/orgs/${adminAccount._id}/orders/${openOrder._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "open" });
    expect(reopenCancelled.status).toBe(409);
    expect(reopenCancelled.body.code).toBe("illegal_transition");

    const completed = await SharedAdminOrder.create({
      org: adminAccount._id,
      orderNumber: `ORD-${nonce()}`,
      status: "completed",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const patchCompleted = await request(app)
      .patch(`/api/admin/orgs/${adminAccount._id}/orders/${completed._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "open" });
    expect(patchCompleted.status).toBe(409);
    expect(patchCompleted.body.code).toBe("illegal_transition");

    const patchToCompleted = await request(app)
      .patch(`/api/admin/orgs/${adminAccount._id}/orders/${openOrder._id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "completed" });
    expect(patchToCompleted.status).toBe(409);
    expect(patchToCompleted.body.code).toBe("illegal_transition");
  });
});