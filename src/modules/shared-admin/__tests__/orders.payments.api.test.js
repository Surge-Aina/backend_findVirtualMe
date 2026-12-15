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
const { migrateOrderPaymentsLedger } = require("../orderPaymentsLedgerMigration");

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

  it("records exactly one payment under concurrent duplicate Idempotency-Key", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    const key = `concurrent-${nonce()}`;
    const body = { amount: 1000, method: "cash" };
    const post = () =>
      request(app)
        .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", key)
        .send(body);

    const results = await Promise.all([post(), post(), post(), post()]);
    const successes = results.filter((res) => res.status === 201);
    const inProgress = results.filter((res) => res.status === 409 && res.body.code === "idempotency_in_progress");
    expect(successes).toHaveLength(1);
    expect(inProgress.length + successes.length).toBe(4);
    expect(await SharedAdminPayment.countDocuments({ orderId: order._id })).toBe(1);
    expect(await SharedAdminOrderEvent.countDocuments({ orderId: order._id })).toBe(1);

    const stored = await SharedAdminOrder.findById(order._id).lean();
    expect(stored.paidTotalCents).toBe(1000);

    const retries = await Promise.all([post(), post()]);
    expect(retries.every((res) => res.status === 201)).toBe(true);
    expect(retries[0].body).toEqual(successes[0].body);
    expect(await SharedAdminPayment.countDocuments({ orderId: order._id })).toBe(1);
  });

  async function assertParallelPaymentsBounded({
    parallelCount,
    amountEach,
    trials = 25,
  }) {
    for (let trial = 0; trial < trials; trial += 1) {
      const { account, token } = await seedOrgWithRole("account_admin");
      const order = await seedOpenOrder(account._id);
      const posts = Array.from({ length: parallelCount }, (_, i) =>
        request(app)
          .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", `race-${trial}-${i}-${nonce()}`)
          .send({ amount: amountEach, method: "cash" })
      );
      const results = await Promise.all(posts);
      expect(results.every((res) => res.status !== 500)).toBe(true);
      const successes = results.filter((res) => res.status === 201);
      const maxPayments = Math.floor(10000 / amountEach);
      expect(successes.length).toBeLessThanOrEqual(maxPayments);
      const paymentCount = await SharedAdminPayment.countDocuments({ orderId: order._id });
      expect(paymentCount).toBe(successes.length);
      const stored = await SharedAdminOrder.findById(order._id).lean();
      const payments = await SharedAdminPayment.find({ orderId: order._id }).lean();
      const activeSum = payments
        .filter((p) => !p.voidedAt)
        .reduce((sum, p) => sum + p.amount, 0);
      expect(stored.ledgerPaymentTotalCents).toBe(activeSum);
      expect(stored.paidTotalCents).toBeLessThanOrEqual(10000);
      expect(activeSum).toBeLessThanOrEqual(10000);
      if (parallelCount === 4 && amountEach === 3000) {
        expect(successes.length).toBeLessThanOrEqual(3);
      }
    }
  }

  it("never leaves cancelled orders with active payments under cancel/payment race", async () => {
    const trials = Number(process.env.PAYMENT_CANCEL_RACE_TRIALS) || 25;
    for (let trial = 0; trial < trials; trial += 1) {
      const { account, token } = await seedOrgWithRole("account_admin");
      const order = await seedOpenOrder(account._id);
      const [cancelRes, payRes] = await Promise.all([
        request(app)
          .patch(`/api/admin/orgs/${account._id}/orders/${order._id}`)
          .set("Authorization", `Bearer ${token}`)
          .send({ status: "cancelled" }),
        request(app)
          .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", `cancel-race-${trial}-${nonce()}`)
          .send({ amount: 3000, method: "cash" }),
      ]);
      expect(cancelRes.status).not.toBe(500);
      expect(payRes.status).not.toBe(500);
      const stored = await SharedAdminOrder.findById(order._id).lean();
      const activePayments = await SharedAdminPayment.countDocuments({
        orderId: order._id,
        voidedAt: null,
      });
      if (stored.status === "cancelled") {
        expect(activePayments).toBe(0);
      }
    }
  });

  it("keeps ledger aligned when complete races with payment", async () => {
    const trials = Number(process.env.PAYMENT_COMPLETE_RACE_TRIALS) || 25;
    for (let trial = 0; trial < trials; trial += 1) {
      const { account, token } = await seedOrgWithRole("account_admin");
      const order = await seedOpenOrder(account._id);
      const [completeRes, payRes] = await Promise.all([
        request(app)
          .post(`/api/admin/orgs/${account._id}/orders/${order._id}/complete`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", `complete-race-${trial}-${nonce()}`),
        request(app)
          .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
          .set("Authorization", `Bearer ${token}`)
          .set("Idempotency-Key", `pay-complete-race-${trial}-${nonce()}`)
          .send({ amount: 3000, method: "cash" }),
      ]);
      expect(completeRes.status).not.toBe(500);
      expect(payRes.status).not.toBe(500);
      const payments = await SharedAdminPayment.find({ orderId: order._id }).lean();
      const activeSum = payments
        .filter((p) => !p.voidedAt)
        .reduce((sum, p) => sum + p.amount, 0);
      const stored = await SharedAdminOrder.findById(order._id).lean();
      if (activeSum > 0) {
        expect(stored.ledgerPaymentTotalCents).toBe(activeSum);
      }
    }
  });

  it("bounds parallel different-key payments (4 workers, CI trials)", async () => {
    const trials = Number(process.env.PAYMENT_RACE_TRIALS) || 25;
    await assertParallelPaymentsBounded({ parallelCount: 4, amountEach: 3000, trials });
  });

  it("bounds parallel different-key payments (8 workers, CI trials)", async () => {
    const trials = Math.max(10, Math.floor((Number(process.env.PAYMENT_RACE_TRIALS) || 25) / 2));
    await assertParallelPaymentsBounded({ parallelCount: 8, amountEach: 1500, trials });
  });

  it("rejects concurrent payments with different keys that would overpay", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    const pay = (key, amount) =>
      request(app)
        .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", key)
        .send({ amount, method: "cash" });

    const results = await Promise.all([
      pay(`k-a-${nonce()}`, 6000),
      pay(`k-b-${nonce()}`, 6000),
    ]);
    expect(results.filter((res) => res.status === 201)).toHaveLength(1);
    const rejected = results.find((res) => res.status === 409);
    expect(rejected?.body?.code).toBe("payment_exceeds_balance");
    expect(rejected?.body?.balanceDue).toBe(4000);
    expect(await SharedAdminPayment.countDocuments({ orderId: order._id })).toBe(1);
    expect((await SharedAdminOrder.findById(order._id).lean()).paidTotalCents).toBe(6000);
  });

  const invalidPaymentBodies = [
    { label: "amount zero", body: { amount: 0, method: "cash" } },
    { label: "amount negative", body: { amount: -1, method: "cash" } },
    { label: "amount fractional", body: { amount: 1.5, method: "cash" } },
    { label: "amount missing", body: { method: "cash" } },
    { label: "amount string", body: { amount: "100", method: "cash" } },
    { label: "amount boolean", body: { amount: true, method: "cash" } },
    { label: "method missing", body: { amount: 100 } },
    { label: "method invalid", body: { amount: 100, method: "crypto" } },
    {
      label: "note too long",
      body: { amount: 100, method: "cash", note: "x".repeat(501) },
    },
    { label: "note non-string", body: { amount: 100, method: "cash", note: 42 } },
    { label: "unknown field", body: { amount: 100, method: "cash", extra: "x" } },
  ];

  it.each(invalidPaymentBodies)("returns 422 unprocessable_entity for $label", async ({ body }) => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `val-${nonce()}`)
      .send(body);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("unprocessable_entity");
    expect(await SharedAdminPayment.countDocuments({ orderId: order._id })).toBe(0);
  });

  it("keeps newly completed orders unpaid until a payment is recorded", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    const complete = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `complete-${nonce()}`);
    expect(complete.status).toBe(200);
    expect(complete.body.status).toBe("completed");
    expect(complete.body.paymentStatus).toBe("notPaid");
    expect(complete.body.paidTotal).toBe(0);
    expect(complete.body.totals.totalCents - complete.body.paidTotal).toBe(10000);

    const pay = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/payments`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `pay-after-complete-${nonce()}`)
      .send({ amount: 2500, method: "cash" });
    expect(pay.status).toBe(201);
    expect(pay.body.amount).toBe(2500);
  });

  it("reads legacy pre-ledger completed orders as paid without mutating stored baseline", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const legacyId = new mongoose.Types.ObjectId();
    const orderNumber = `LEG-${nonce()}`;
    await SharedAdminOrder.collection.insertOne({
      _id: legacyId,
      org: account._id,
      orderNumber,
      status: "completed",
      currency: "USD",
      lineItems: [{ name: "Service", quantity: 1, unitPriceCents: 5000, lineTotalCents: 5000 }],
      subtotalCents: 5000,
      taxCents: 0,
      totalCents: 5000,
      paymentStatus: "paid",
      paidTotalCents: 0,
      refundedTotalCents: 0,
      refundableAmountCents: 0,
      createdAt: new Date("2020-01-01T00:00:00.000Z"),
      updatedAt: new Date("2020-01-01T00:00:00.000Z"),
    });

    const before = await SharedAdminOrder.collection.findOne({ _id: legacyId });
    const read = await request(app)
      .get(`/api/admin/orgs/${account._id}/orders/${legacyId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(read.status).toBe(200);
    expect(read.body.paidTotal).toBe(5000);
    expect(read.body.paymentStatus).toBe("paid");

    const stored = await SharedAdminOrder.collection.findOne({ _id: legacyId });
    expect(stored.legacyPaidBaselineCents).toBeFalsy();
    expect(stored.paymentsLedgerVersion).toBeFalsy();
    expect(stored.paidTotalCents).toBe(before.paidTotalCents);
    expect(stored.paymentStatus).toBe(before.paymentStatus);
  });

  it("migrates pre-deploy open orders then allows completion without implicit paid", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const legacyOpenId = new mongoose.Types.ObjectId();
    await SharedAdminOrder.collection.insertOne({
      _id: legacyOpenId,
      org: account._id,
      orderNumber: `PRE-${nonce()}`,
      status: "open",
      currency: "USD",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 8000, lineTotalCents: 8000 }],
      subtotalCents: 8000,
      taxCents: 0,
      totalCents: 8000,
      paymentStatus: "notPaid",
      paidTotalCents: 0,
      refundedTotalCents: 0,
      refundableAmountCents: 0,
      createdAt: new Date("2019-06-01T00:00:00.000Z"),
      updatedAt: new Date("2019-06-01T00:00:00.000Z"),
    });

    const first = await migrateOrderPaymentsLedger();
    expect(first.migrated).toBe(1);
    const second = await migrateOrderPaymentsLedger();
    expect(second.migrated).toBe(0);

    const migrated = await SharedAdminOrder.collection.findOne({ _id: legacyOpenId });
    expect(migrated.paymentsLedgerVersion).toBe(1);
    expect(migrated.legacyPaidBaselineCents).toBeFalsy();

    const complete = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${legacyOpenId}/complete`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `complete-pre-${nonce()}`);
    expect(complete.status).toBe(200);
    expect(complete.body.paymentStatus).toBe("notPaid");
    expect(complete.body.paidTotal).toBe(0);
  });

  it("migration skips orders that already have explicit legacyPaidBaselineCents", async () => {
    const { account } = await seedOrgWithRole("account_admin");
    const legacyId = new mongoose.Types.ObjectId();
    await SharedAdminOrder.collection.insertOne({
      _id: legacyId,
      org: account._id,
      orderNumber: `SKIP-${nonce()}`,
      status: "completed",
      currency: "USD",
      lineItems: [{ name: "Svc", quantity: 1, unitPriceCents: 4000, lineTotalCents: 4000 }],
      subtotalCents: 4000,
      taxCents: 0,
      totalCents: 4000,
      paymentStatus: "paid",
      paidTotalCents: 4000,
      legacyPaidBaselineCents: 2500,
      refundedTotalCents: 0,
      refundableAmountCents: 0,
    });

    const result = await migrateOrderPaymentsLedger();
    expect(result.migrated).toBe(0);
    const stored = await SharedAdminOrder.collection.findOne({ _id: legacyId });
    expect(stored.paymentsLedgerVersion).toBeFalsy();
    expect(stored.legacyPaidBaselineCents).toBe(2500);
  });

  it("migration idempotency stamps legacy completed baseline once", async () => {
    const { account } = await seedOrgWithRole("account_admin");
    const legacyId = new mongoose.Types.ObjectId();
    await SharedAdminOrder.collection.insertOne({
      _id: legacyId,
      org: account._id,
      orderNumber: `MIG-${nonce()}`,
      status: "completed",
      currency: "USD",
      lineItems: [{ name: "Svc", quantity: 1, unitPriceCents: 3000, lineTotalCents: 3000 }],
      subtotalCents: 3000,
      taxCents: 0,
      totalCents: 3000,
      paymentStatus: "paid",
      paidTotalCents: 0,
      refundedTotalCents: 0,
      refundableAmountCents: 0,
    });

    await migrateOrderPaymentsLedger();
    await migrateOrderPaymentsLedger();
    const stored = await SharedAdminOrder.collection.findOne({ _id: legacyId });
    expect(stored.paymentsLedgerVersion).toBe(1);
    expect(stored.legacyPaidBaselineCents).toBe(3000);
    expect(stored.paidTotalCents).toBe(3000);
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