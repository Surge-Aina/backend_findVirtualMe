const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const { SharedAdminAccountingDocument } = require("../models/SharedAdminAccountingDocument");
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

async function seedOpenOrder(orgId, overrides = {}) {
  const openedAt = overrides.openedAt || new Date();
  return SharedAdminOrder.create({
    org: orgId,
    orderNumber: `ORD-${nonce()}`,
    status: "open",
    openedAt,
    currency: "USD",
    lineItems: [{ name: "Widget", quantity: 1, unitPriceCents: 10000, lineTotalCents: 10000 }],
    subtotalCents: 10000,
    taxCents: 0,
    totalCents: 10000,
    paymentStatus: "notPaid",
    paidTotalCents: 0,
    refundedTotalCents: 0,
    refundableAmountCents: 0,
    customerFirstName: "Jane",
    customerLastName: "Doe",
    customerEmail: "jane@example.test",
    ...overrides,
  });
}

async function issueInvoice(account, token, orderId) {
  return request(app)
    .post(`/api/admin/orgs/${account._id}/accounting/documents`)
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", `inv-${nonce()}`)
    .send({ kind: "invoice", orderId: String(orderId) });
}

async function cancelOrderApi(account, token, orderId) {
  return request(app)
    .patch(`/api/admin/orgs/${account._id}/orders/${orderId}`)
    .set("Authorization", `Bearer ${token}`)
    .send({ status: "cancelled" });
}

async function issueCancelCn(account, token, orderId, idem = `cn-cancel-${nonce()}`) {
  return request(app)
    .post(`/api/admin/orgs/${account._id}/accounting/documents`)
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", idem)
    .send({ kind: "credit_note", orderId: String(orderId) });
}

async function sumCnForOrder(orgId, orderId) {
  const rows = await SharedAdminAccountingDocument.find({
    org: orgId,
    orderId,
    kind: "credit_note",
  }).lean();
  return rows.reduce((s, r) => s + r.amountCents, 0);
}

describe("shared-admin accounting API", () => {
  beforeEach(async () => {
    await mongoose.connection.dropCollection("sharedadminaccountingdocuments").catch(() => {});
    await mongoose.connection.dropCollection("sharedadminaccountingsequences").catch(() => {});
    await SharedAdminAccountingDocument.createIndexes();
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
  });

  it("returns 503 module_disabled when accounting flag is off", async () => {
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "false";
    const { account, token } = await seedOrgWithRole("account_admin");
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/settings`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("module_disabled");
  });

  it("GET period-lock returns closedAt and closedBy null when unlocked", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/period-lock`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      closedThrough: null,
      closedAt: null,
      closedBy: null,
    });
  });

  it("locks timezone after period close and stays locked after reopen", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const day1 = new Date();
    day1.setUTCDate(day1.getUTCDate() - 3);
    const day2 = new Date();
    day2.setUTCDate(day2.getUTCDate() - 2);
    const close1 = day1.toISOString().slice(0, 10);
    const close2 = day2.toISOString().slice(0, 10);
    await request(app)
      .put(`/api/admin/orgs/${account._id}/accounting/period-lock`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `close-${nonce()}`)
      .send({ closedThrough: close1 });
    await request(app)
      .put(`/api/admin/orgs/${account._id}/accounting/period-lock`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `close-${nonce()}`)
      .send({ closedThrough: close2, reason: "Adjust close window" });
    await request(app)
      .put(`/api/admin/orgs/${account._id}/accounting/period-lock`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", `close-${nonce()}`)
      .send({ closedThrough: close1, reason: "Reopen for correction" });
    const putTz = await request(app)
      .put(`/api/admin/orgs/${account._id}/accounting/settings`)
      .set("Authorization", `Bearer ${token}`)
      .send({ timezone: "America/New_York" });
    expect(putTz.status).toBe(409);
    expect(putTz.body.code).toBe("timezone_locked");
  });

  it("viewer cannot access accounting settings", async () => {
    const { account, token } = await seedOrgWithRole("viewer");
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/settings`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it("CSV export contains no customer PII columns", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    await issueInvoice(account, token, order._id);
    const csv = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/ledger.csv`)
      .set("Authorization", `Bearer ${token}`);
    expect(csv.status).toBe(200);
    const text = csv.text;
    expect(text.toLowerCase()).not.toMatch(/email|phone|jane/);
    expect(text).toContain("id,occurredAt,type");
  });

  it("never logs customer name from document issue", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const order = await seedOpenOrder(account._id);
    const spy = jest.spyOn(console, "info").mockImplementation(() => {});
    await issueInvoice(account, token, order._id);
    const logged = spy.mock.calls.find((c) => c[0] === "shared_admin_accounting_document_issued");
    expect(logged).toBeTruthy();
    expect(JSON.stringify(logged[1])).not.toMatch(/Jane/);
    spy.mockRestore();
  });

  describe("credit notes", () => {
    it("rejects cancellation credit note when order is not cancelled", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const order = await seedOpenOrder(account._id);
      await issueInvoice(account, token, order._id);
      const cn = await issueCancelCn(account, token, order._id);
      expect(cn.status).toBe(409);
      expect(cn.body.code).toBe("order_not_cancelled");
    });

    it("issues cancellation credit note for invoice total after cancel", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const order = await seedOpenOrder(account._id);
      await issueInvoice(account, token, order._id);
      expect((await cancelOrderApi(account, token, order._id)).status).toBe(200);
      const cn = await issueCancelCn(account, token, order._id);
      expect(cn.status).toBe(201);
      expect(cn.body.amount).toBe(10000);
      expect(cn.body.orderNumber).toBe(order.orderNumber);
      expect(cn.body.printPath).toContain("/accounting/documents/");
    });

    it("rejects refundId and caller amountCents", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const order = await seedOpenOrder(account._id);
      await issueInvoice(account, token, order._id);
      await cancelOrderApi(account, token, order._id);
      const refund = await request(app)
        .post(`/api/admin/orgs/${account._id}/accounting/documents`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", `cn-${nonce()}`)
        .send({
          kind: "credit_note",
          orderId: String(order._id),
          refundId: new mongoose.Types.ObjectId().toString(),
        });
      expect(refund.status).toBe(409);
      expect(refund.body.code).toBe("refunds_not_supported");
      const extra = await request(app)
        .post(`/api/admin/orgs/${account._id}/accounting/documents`)
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", `cn-${nonce()}`)
        .send({ kind: "credit_note", orderId: String(order._id), amountCents: 100 });
      expect(extra.status).toBe(422);
    });

    it("parallel cancellation credit notes keep one issuance", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const order = await seedOpenOrder(account._id);
      await issueInvoice(account, token, order._id);
      await cancelOrderApi(account, token, order._id);
      const results = await Promise.allSettled([
        issueCancelCn(account, token, order._id, `par-${nonce()}-a`),
        issueCancelCn(account, token, order._id, `par-${nonce()}-b`),
      ]);
      const statuses = results.map((r) => (r.status === "fulfilled" ? r.value.status : 500));
      expect(statuses.filter((s) => s >= 500).length).toBe(0);
      expect(statuses.filter((s) => s === 201).length).toBe(1);
      const sum = await sumCnForOrder(account._id, order._id);
      expect(sum).toBe(10000);
    });
  });

  it("filters ledger list and CSV export by currency query", async () => {
    const { account, token } = await seedOrgWithRole("account_admin");
    const usdOrder = await seedOpenOrder(account._id, { currency: "USD" });
    const eurOrder = await seedOpenOrder(account._id, {
      currency: "EUR",
      customerEmail: "buyer@example.test",
    });
    await issueInvoice(account, token, usdOrder._id);
    await issueInvoice(account, token, eurOrder._id);

    const usdOnly = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/ledger`)
      .set("Authorization", `Bearer ${token}`)
      .query({ currency: "usd", limit: 50 });
    expect(usdOnly.status).toBe(200);
    expect(usdOnly.body.items.length).toBeGreaterThan(0);
    expect(usdOnly.body.items.every((row) => row.currency === "USD")).toBe(true);

    const eurCsv = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/ledger.csv`)
      .set("Authorization", `Bearer ${token}`)
      .query({ currency: "EUR" });
    expect(eurCsv.status).toBe(200);
    expect(eurCsv.text).toContain(",EUR,");
    expect(eurCsv.text).not.toContain(",USD,");

    const bad = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/ledger`)
      .set("Authorization", `Bearer ${token}`)
      .query({ currency: "US" });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe("validation_failed");
  });

  it("editor can issue but not export", async () => {
    const { account, token } = await seedOrgWithRole("editor");
    const csv = await request(app)
      .get(`/api/admin/orgs/${account._id}/accounting/ledger.csv`)
      .set("Authorization", `Bearer ${token}`);
    expect(csv.status).toBe(403);
  });

  it("redactPiiForLog strips customer fields", () => {
    const payload = redactPiiForLog({
      customerName: "Jane",
      customerEmail: "a@test.example",
      customerAddress: { line1: "1 Main" },
    });
    expect(payload.customerName).toBe("[redacted]");
    expect(payload.customerEmail).toBe("[redacted]");
    expect(payload.customerAddress).toBe("[redacted]");
  });
});