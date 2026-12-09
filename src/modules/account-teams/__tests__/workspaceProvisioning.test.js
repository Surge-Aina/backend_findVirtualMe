const mongoose = require("mongoose");
const Account = require("../models/Account");
const AccountMembership = require("../models/AccountMembership");
const Portfolio = require("../../portfolios/models/Portfolio");
const User = require("../../../shared/models/User");
const {
  ensureOwnerWorkspaceAccount,
  attachPortfolioToOwnerWorkspace,
} = require("../workspaceProvisioning.service");

const OWNER_ID = "507f1f77bcf86cd799439011";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function upsertOwner() {
  return User.findOneAndUpdate(
    { _id: OWNER_ID },
    {
      username: `owner_${nonce()}`,
      email: `owner.${nonce()}@example.test`,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    },
    { upsert: true, new: true }
  );
}

describe("workspaceProvisioning", () => {
  const originalFlag = process.env.ACCOUNT_TEAMS_ENABLED;

  beforeEach(async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    await upsertOwner();
    await AccountMembership.deleteMany({ user: OWNER_ID });
    await Account.deleteMany({ createdFromOwner: OWNER_ID });
    await Portfolio.deleteMany({ owner: OWNER_ID });
  });

  afterAll(() => {
    if (originalFlag === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = originalFlag;
  });

  it("creates Workspace account and admin membership when owner has none", async () => {
    const accountId = await ensureOwnerWorkspaceAccount(OWNER_ID);
    expect(accountId).toBeTruthy();

    const account = await Account.findById(accountId).lean();
    expect(account.name).toMatch(/'s workspace$/);
    expect(String(account.createdFromOwner)).toBe(OWNER_ID);

    const membership = await AccountMembership.findOne({
      account: accountId,
      user: OWNER_ID,
    }).lean();
    expect(membership.role).toBe("account_admin");
    expect(membership.status).toBe("active");
  });

  it("uses business name for new workspaces when set on the owner", async () => {
    await User.findByIdAndUpdate(OWNER_ID, { businessName: "Demo Crumb Bakery" });
    await AccountMembership.deleteMany({ user: OWNER_ID });
    await Account.deleteMany({ createdFromOwner: OWNER_ID });

    const accountId = await ensureOwnerWorkspaceAccount(OWNER_ID);
    const account = await Account.findById(accountId).lean();
    expect(account.name).toBe("Demo Crumb Bakery");
  });

  it("is idempotent when called repeatedly", async () => {
    const first = await ensureOwnerWorkspaceAccount(OWNER_ID);
    const second = await ensureOwnerWorkspaceAccount(OWNER_ID);
    expect(String(first)).toBe(String(second));
    const accountCount = await Account.countDocuments({ createdFromOwner: OWNER_ID });
    expect(accountCount).toBe(1);
  });

  it("links an unassigned portfolio to a new workspace", async () => {
    const portfolio = await Portfolio.create({
      owner: OWNER_ID,
      template: "agent",
      title: "Auto workspace",
      slug: `ws-${nonce()}`,
      sections: [],
    });
    await attachPortfolioToOwnerWorkspace(portfolio._id, OWNER_ID);
    const updated = await Portfolio.findById(portfolio._id).lean();
    expect(updated.account).toBeTruthy();
    const membership = await AccountMembership.findOne({
      user: OWNER_ID,
      role: "account_admin",
      status: "active",
    }).lean();
    expect(String(updated.account)).toBe(String(membership.account));
  });

  it("does not link portfolios to another team where the user is only account_admin", async () => {
    const otherOwner = new mongoose.Types.ObjectId();
    const foreignTeam = await Account.create({
      name: "Foreign team",
      createdBy: otherOwner,
    });
    await AccountMembership.create({
      account: foreignTeam._id,
      user: OWNER_ID,
      email: `owner.${nonce()}@example.test`,
      role: "account_admin",
      status: "active",
    });

    const portfolio = await Portfolio.create({
      owner: OWNER_ID,
      template: "agent",
      title: "Personal site",
      slug: `link-${nonce()}`,
      sections: [],
    });
    const linkedAccount = await attachPortfolioToOwnerWorkspace(portfolio._id, OWNER_ID);
    const personal = await Account.findOne({ createdFromOwner: OWNER_ID }).lean();
    expect(personal).toBeTruthy();
    expect(String(linkedAccount)).toBe(String(personal._id));
    expect(String(linkedAccount)).not.toBe(String(foreignTeam._id));
  });

  it("reuses an existing createdFromOwner workspace", async () => {
    const personal = await Account.create({
      name: "Workspace",
      createdFromOwner: OWNER_ID,
      createdBy: OWNER_ID,
    });
    const portfolio = await Portfolio.create({
      owner: OWNER_ID,
      template: "agent",
      title: "Second site",
      slug: `second-${nonce()}`,
      sections: [],
    });
    const linkedAccount = await attachPortfolioToOwnerWorkspace(portfolio._id, OWNER_ID);
    expect(String(linkedAccount)).toBe(String(personal._id));
    const count = await Account.countDocuments({ createdFromOwner: OWNER_ID });
    expect(count).toBe(1);
  });

  it("does nothing when ACCOUNT_TEAMS_ENABLED is false", async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "false";
    const accountId = await ensureOwnerWorkspaceAccount(OWNER_ID);
    expect(accountId).toBeNull();
    const count = await Account.countDocuments({ createdFromOwner: OWNER_ID });
    expect(count).toBe(0);
  });
});