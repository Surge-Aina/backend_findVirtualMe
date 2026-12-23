const mongoose = require("mongoose");
const Account = require("../../../account-teams/models/Account");
const AccountMembership = require("../../../account-teams/models/AccountMembership");
const User = require("../../../../shared/models/User");
const SharedAdminOrder = require("../../models/SharedAdminOrder");
const accountingService = require("../accounting.service");

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

describe("exportAccountingLedgerCsvV2 truncation (service)", () => {
  const saved = {};

  beforeEach(() => {
    saved.v2 = process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED;
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
  });

  afterEach(() => {
    if (saved.v2 === undefined) delete process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED;
    else process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = saved.v2;
  });

  it("truncates at 10,000 ledger rows without mocks", async () => {
    const userId = new mongoose.Types.ObjectId();
    const email = `export.${nonce()}@example.test`;
    await User.create({
      _id: userId,
      username: `export_${nonce()}`,
      email,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const account = await Account.create({
      name: "Export Workspace",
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
    const openedAt = new Date("2026-06-02T10:00:00.000Z");
    const docs = Array.from({ length: 10001 }, (_v, i) => ({
      org: account._id,
      orderNumber: `BULK-${i}`,
      status: "open",
      openedAt,
      currency: "USD",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      taxCents: 0,
      totalCents: 100,
      paymentStatus: "notPaid",
      paidTotalCents: 0,
      refundedTotalCents: 0,
      refundableAmountCents: 0,
    }));
    await SharedAdminOrder.insertMany(docs, { ordered: false });

    const actor = { _id: userId, id: userId, role: "customer" };
    const result = await accountingService.exportAccountingLedgerCsvV2(account._id, actor, {
      from: "2026-06-01",
      to: "2026-06-30",
    });
    expect(result.truncated).toBe(true);
    expect(result.rowCount).toBe(10000);
    const dataLines = result.csv.trimEnd().split("\r\n").slice(1);
    expect(dataLines).toHaveLength(10000);
  }, 120000);
});