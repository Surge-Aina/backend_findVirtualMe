const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const accountingService = require("../accounting/accounting.service");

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

describe("shared-admin accounting v2 API", () => {
  const saved = {};

  beforeEach(() => {
    saved.v2 = process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED;
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
  });

  afterEach(() => {
    if (saved.v2 === undefined) delete process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED;
    else process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = saved.v2;
    jest.restoreAllMocks();
  });

  describe("flag off", () => {
    beforeEach(() => {
      process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "false";
    });

    it("returns 404 for period-summary and export.csv", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const q = "from=2026-01-01&to=2026-01-07";
      const summary = await request(app)
        .get(`/api/admin/orgs/${account._id}/accounting/period-summary?${q}`)
        .set("Authorization", `Bearer ${token}`);
      expect(summary.status).toBe(404);

      const csv = await request(app)
        .get(`/api/admin/orgs/${account._id}/accounting/export.csv?${q}`)
        .set("Authorization", `Bearer ${token}`);
      expect(csv.status).toBe(404);
    });

    it("leaves legacy accounting summary reachable", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const res = await request(app)
        .get(`/api/admin/orgs/${account._id}/accounting/summary`)
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty("items");
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "true";
    });

    async function seedChargedOrder(orgId, { openedAt, totalCents = 11800, taxCents = 1800 } = {}) {
      const at = openedAt || new Date("2026-06-15T12:00:00.000Z");
      return SharedAdminOrder.create({
        org: orgId,
        orderNumber: `ORD-${nonce()}`,
        status: "open",
        openedAt: at,
        currency: "USD",
        lineItems: [{ name: "Widget", quantity: 1, unitPriceCents: 10000, lineTotalCents: 10000 }],
        subtotalCents: 10000,
        taxCents,
        totalCents,
        paymentStatus: "notPaid",
        paidTotalCents: 0,
        refundedTotalCents: 0,
        refundableAmountCents: 0,
        customerEmail: "buyer@example.test",
      });
    }

    it("rejects missing dates, bad range, and PII query params with invalid_query", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const missing = await request(app)
        .get(`/api/admin/orgs/${account._id}/accounting/period-summary`)
        .set("Authorization", `Bearer ${token}`);
      expect(missing.status).toBe(400);
      expect(missing.body.code).toBe("invalid_query");

      const reversed = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/period-summary?from=2026-06-10&to=2026-06-01`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(reversed.status).toBe(400);
      expect(reversed.body.code).toBe("invalid_query");

      const tooLong = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/period-summary?from=2025-01-01&to=2026-06-01`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.code).toBe("invalid_query");

      const pii = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/period-summary?from=2026-06-01&to=2026-06-07&email=x@example.test`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(pii.status).toBe(400);
      expect(pii.body.code).toBe("invalid_query");

      const unknown = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/export.csv?from=2026-06-01&to=2026-06-07&limit=10`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(unknown.status).toBe(400);
      expect(unknown.body.code).toBe("invalid_query");
    });

    it("rejects impossible calendar dates with invalid_query", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      for (const bad of ["2026-02-31", "2026-02-29", "2026-13-01", "2026-00-10"]) {
        const summary = await request(app)
          .get(
            `/api/admin/orgs/${account._id}/accounting/period-summary?from=${bad}&to=2026-06-07`
          )
          .set("Authorization", `Bearer ${token}`);
        expect(summary.status).toBe(400);
        expect(summary.body.code).toBe("invalid_query");
      }
      const leap = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/period-summary?from=2024-02-29&to=2024-03-01`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(leap.status).toBe(200);
    });

    it("returns per-currency minor-unit totals and optional previous_period compare", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      await seedChargedOrder(account._id, {
        openedAt: new Date("2026-06-03T10:00:00.000Z"),
        totalCents: 11800,
        taxCents: 1800,
      });
      await seedChargedOrder(account._id, {
        openedAt: new Date("2026-05-28T10:00:00.000Z"),
        totalCents: 5000,
        taxCents: 0,
      });

      const res = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/period-summary?from=2026-06-01&to=2026-06-07&compare=previous_period`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toMatch(/no-store/);
      expect(res.body.from).toBe("2026-06-01");
      expect(res.body.to).toBe("2026-06-07");
      expect(res.body.feesTracked).toBe(false);
      expect(res.body.payoutsTracked).toBe(false);
      const usd = res.body.currencies.find((c) => c.currency === "USD");
      expect(usd).toMatchObject({
        grossSales: 11800,
        cancellations: 0,
        refunds: 0,
        netRevenue: 11800,
        taxCollected: 1800,
        received: 0,
        transactionCount: 1,
        fees: 0,
        payouts: 0,
      });
      expect(res.body.previousPeriod.from).toBe("2026-05-25");
      expect(res.body.previousPeriod.to).toBe("2026-05-31");
      const prevUsd = res.body.previousPeriod.currencies.find((c) => c.currency === "USD");
      expect(prevUsd.delta.grossSales).toMatchObject({
        current: 11800,
        previous: 5000,
        amountDelta: 6800,
      });
    });

    it("export.csv caps at 10,000 rows with truncation headers and CRLF", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      const openedAt = new Date("2026-06-02T10:00:00.000Z");
      const stubEntries = Array.from({ length: 10001 }, (_v, i) => ({
        id: `led_charge_${i}`,
        type: "charge",
        occurredAt: openedAt,
        orderId: `ord_${i}`,
        orderNumber: String(i),
        paymentId: null,
        refundId: null,
        currency: "USD",
        amount: 100,
        debitAccount: "receivable",
        creditAccount: "revenue",
        taxTotal: 0,
      }));
      jest
        .spyOn(accountingService, "exportAccountingLedgerCsvV2")
        .mockResolvedValueOnce({
          csv: require("../accounting/accounting.ledger").entriesToCsv(
            stubEntries.slice(0, 10000)
          ),
          truncated: true,
          rowCount: 10000,
          filename: "ledger-2026-06-07.csv",
        });

      const res = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/export.csv?from=2026-06-01&to=2026-06-07`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.headers["cache-control"]).toMatch(/no-store/);
      expect(res.headers["content-disposition"]).toMatch(/attachment; filename="ledger-/);
      expect(res.headers["x-export-truncated"]).toBe("true");
      expect(res.headers["x-export-row-count"]).toBe("10000");
      expect(res.text).toContain("\r\n");
      const dataLines = res.text.trimEnd().split("\r\n").slice(1);
      expect(dataLines).toHaveLength(10000);
    });

    it("export.csv neutralizes spreadsheet formula injection in cells", async () => {
      const { account, token } = await seedOrgWithRole("account_admin");
      await SharedAdminOrder.create({
        org: account._id,
        orderNumber: "=evil-cmd",
        status: "open",
        openedAt: new Date("2026-06-02T10:00:00.000Z"),
        currency: "USD",
        lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
        subtotalCents: 100,
        taxCents: 0,
        totalCents: 100,
        paymentStatus: "notPaid",
        paidTotalCents: 0,
        customerEmail: "buyer@example.test",
      });
      const res = await request(app)
        .get(
          `/api/admin/orgs/${account._id}/accounting/export.csv?from=2026-06-01&to=2026-06-07`
        )
        .set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(200);
      expect(res.text).toContain("'=evil-cmd");
      expect(res.headers["x-export-truncated"]).toBe("false");
    });
  });
});

describe("accounting v2 OpenAPI conformance (period-summary)", () => {
  const expressApp = express();
  expressApp.use(express.json());
  expressApp.use("/api/admin", sharedAdminRoutes);

  beforeEach(() => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "true";
  });

  it("GET period-summary matches AccountingPeriodSummary schema", async () => {
    const {
      loadDereferencedSpec,
      createAjv,
      jsonResponseSchema,
      validateAgainstSchema,
    } = require("../../../../tests/shared-admin/openapiConformance.helpers");
    const accounting = await loadDereferencedSpec("accounting");
    const schema = jsonResponseSchema(
      accounting,
      "/orgs/{orgId}/accounting/period-summary",
      "get"
    );
    const ajv = createAjv();
    const userId = new mongoose.Types.ObjectId();
    const email = `admin.${nonce()}@example.test`;
    await User.create({
      _id: userId,
      username: `admin_${nonce()}`,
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
      role: "account_admin",
      status: "active",
    });
    const token = tokenFor(userId);
    await SharedAdminOrder.create({
      org: account._id,
      orderNumber: "1001",
      status: "open",
      openedAt: new Date("2026-07-01T10:00:00.000Z"),
      currency: "USD",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 1000, lineTotalCents: 1000 }],
      subtotalCents: 1000,
      totalCents: 1000,
      paymentStatus: "notPaid",
      customerEmail: "buyer@example.test",
    });
    const res = await request(expressApp)
      .get(
        `/api/admin/orgs/${account._id}/accounting/period-summary?from=2026-07-01&to=2026-07-07`
      )
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    validateAgainstSchema(ajv, schema, res.body, "GET period-summary");
  });
});