const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const SharedAdminOrderEvent = require("../models/SharedAdminOrderEvent");
const SharedAdminPayment = require("../models/SharedAdminPayment");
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

async function seedOpenOrder(orgId) {
  return SharedAdminOrder.create({
    org: orgId,
    orderNumber: `ORD-${nonce()}`,
    status: "open",
    currency: "USD",
    lineItems: [{ name: "Widget", quantity: 1, unitPriceCents: 10000, lineTotalCents: 10000 }],
    subtotalCents: 10000,
    taxCents: 0,
    totalCents: 10000,
    paymentStatus: "notPaid",
    paidTotalCents: 0,
    refundedTotalCents: 0,
    refundableAmountCents: 0,
  });
}

describe("shared-admin order payments API", () => {
  beforeEach(() => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
  });

  it("requires Idempotency-Key to record a payment", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .send({ amount: 500, method: "cash" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("idempotency_key_required");
  });

  it("records payment, voids with orders:delete, and omits note from events/logs", async () => {
    const { account, userId, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    const idem = `pay-${nonce()}`;
    const note = "Caller memo with private@example.test";
    const record = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send({ amount: 4000, method: "cash", note });
    expect(record.status).toBe(201);
    expect(record.body.amount).toBe(4000);
    expect(record.body.note).toBe(note);

    const events = await SharedAdminOrderEvent.find({ orderId: order._id }).lean();
    expect(events).toHaveLength(1);
    expect(events[0].payload.note).toBeUndefined();
    const redacted = redactPiiForLog({ payment: record.body, event: events[0].payload });
    expect(JSON.stringify(redacted)).not.toContain("private@example.test");

    const replay = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send({ amount: 4000, method: "cash", note });
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(record.body);

    const voidRes = await request(app)
      .post(
        `/api/admin/orgs/${account._id}/orders/${order._id}/payments/${record.body.id}/void`
      )
      .set("Authorization", `Bearer ${token}`);
    expect(voidRes.status).toBe(200);
    expect(voidRes.body.voidedAt).toBeTruthy();

    const voidAgain = await request(app)
      .post(
        `/api/admin/orgs/${account._id}/orders/${order._id}/payments/${record.body.id}/void`
      )
      .set("Authorization", `Bearer ${token}`);
    expect(voidAgain.status).toBe(200);
    expect(voidAgain.body.id).toBe(record.body.id);
    expect(await SharedAdminOrderEvent.countDocuments({ orderId: order._id })).toBe(2);
    void voidRes;
    void userId;
  });

  it("returns 422 when Idempotency-Key is reused on another order", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const orderA = await seedOpenOrder(account._id);
    const orderB = await seedOpenOrder(account._id);
    const key = `shared-${nonce()}`;
    const body = { amount: 100, method: "cash" };
    await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderA._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", key)
      .send(body);
    const cross = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${orderB._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", key)
      .send(body);
    expect(cross.status).toBe(422);
    expect(cross.body.code).toBe("idempotency_key_reused");
    expect(await SharedAdminPayment.countDocuments({ orderId: orderB._id })).toBe(0);
  });

  it("returns payment_exceeds_balance and balance_not_refunded on cancel", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `pay-${nonce()}`)
      .send({ amount: 6000, method: "cash" });
  const over = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `pay-${nonce()}`)
      .send({ amount: 5000, method: "cash" });
    expect(over.status).toBe(409);
    expect(over.body.code).toBe("payment_exceeds_balance");
    expect(over.body.balanceDue).toBe(4000);

    const cancel = await request(app)
      .patch(`/api/admin/orgs/${account._id}/orders/${order._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "cancelled" });
    expect(cancel.status).toBe(409);
    expect(cancel.body.code).toBe("balance_not_refunded");
  });

  it("forbids void without orders:delete", async () => {
    const { account, token } = await seedOrgWithRole("editor");
    const order = await seedOpenOrder(account._id);
    const record = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `pay-${nonce()}`)
      .send({ amount: 100, method: "cash" });
    expect(record.status).toBe(201);
    const voidRes = await request(app)
      .post(
        `/api/admin/orgs/${account._id}/orders/${order._id}/payments/${record.body.id}/void`
      )
      .set("Authorization", `Bearer ${token}`);
    expect(voidRes.status).toBe(403);
  });
});