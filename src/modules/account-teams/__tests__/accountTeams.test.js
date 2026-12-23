const express = require("express");
const request = require("supertest");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
delete mongoose.models.AccountMembership;
const Portfolio = require("../../portfolios/models/Portfolio");
const Account = require("../models/Account");
const AccountMembership = require("../models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminOrgInvite = require("../../shared-admin/models/SharedAdminOrgInvite");
const accountAccess = require("../accountAccess.service");

const OWNER_ID = "507f1f77bcf86cd799439011";
const EDITOR_ID = "507f1f77bcf86cd799439012";
const VIEWER_ID = "507f1f77bcf86cd799439013";
const STRANGER_ID = "507f1f77bcf86cd799439014";

let mockCurrentUser = {
  _id: OWNER_ID,
  id: OWNER_ID,
  role: "customer",
  email: "owner@example.test",
};

jest.mock("../../../shared/middleware/auth", () => (req, _res, next) => {
  req.user = { ...mockCurrentUser };
  next();
});

jest.mock("../../../shared/middleware/optionalAuth", () => (req, _res, next) => {
  const token = req.headers.authorization?.replace("Bearer ", "");
  if (token === "test-session") {
    req.user = { ...mockCurrentUser };
  }
  next();
});

jest.mock("../../../shared/services/s3Service", () => ({
  deleteManyByPrefix: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("openai", () =>
  jest.fn().mockImplementation(() => ({
    chat: { completions: { create: jest.fn() } },
  }))
);

jest.mock("../../../shared/services/emailService", () => ({
  isSmtpConfigured: jest.fn(() => false),
  sendWorkspaceInviteEmail: jest.fn().mockResolvedValue({}),
}));

const portfolioRoutes = require("../../portfolios/portfolio.routes");
delete mongoose.models.AccountMembership;
const accountRoutes = require("../accounts.routes");
const authHttpRoutes = require("../../auth/auth.http.routes");

const app = express();
app.use(express.json());
app.use("/api/portfolios", portfolioRoutes);
app.use("/api/accounts", accountRoutes);
app.use("/api/auth", authHttpRoutes);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function tokenFromInviteLink(link) {
  return new URL(link).searchParams.get("token");
}

async function upsertUser(id, email, role = "customer") {
  return User.findOneAndUpdate(
    { _id: id },
    {
      username: `user_${nonce()}`,
      email,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role,
    },
    { upsert: true, new: true }
  );
}

describe("Account teams", () => {
  const originalFlag = process.env.ACCOUNT_TEAMS_ENABLED;
  const originalSuperEmail = process.env.SUPER_ADMIN_EMAIL;
  const originalSuperHash = process.env.SUPER_ADMIN_PASSWORD_HASH;

  beforeEach(async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SUPER_ADMIN_EMAIL = "super@example.test";
    process.env.SUPER_ADMIN_PASSWORD_HASH = await bcrypt.hash("super-secret", 4);
    await AccountMembership.syncIndexes();
    mockCurrentUser = {
      _id: OWNER_ID,
      id: OWNER_ID,
      role: "customer",
      email: "owner@example.test",
    };
    await upsertUser(OWNER_ID, "owner@example.test");
    await upsertUser(EDITOR_ID, "editor@example.test");
    await upsertUser(VIEWER_ID, "viewer@example.test");
    await upsertUser(STRANGER_ID, "stranger@example.test");
    await Portfolio.deleteMany({
      owner: { $in: [OWNER_ID, EDITOR_ID, VIEWER_ID, STRANGER_ID] },
    });
    await AccountMembership.deleteMany({
      user: { $in: [OWNER_ID, EDITOR_ID, VIEWER_ID, STRANGER_ID] },
    });
    await Account.deleteMany({
      createdFromOwner: { $in: [OWNER_ID, EDITOR_ID, VIEWER_ID, STRANGER_ID] },
    });
  });

  afterAll(() => {
    if (originalFlag === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = originalFlag;
    if (originalSuperEmail === undefined) delete process.env.SUPER_ADMIN_EMAIL;
    else process.env.SUPER_ADMIN_EMAIL = originalSuperEmail;
    if (originalSuperHash === undefined) delete process.env.SUPER_ADMIN_PASSWORD_HASH;
    else process.env.SUPER_ADMIN_PASSWORD_HASH = originalSuperHash;
  });

  async function seedWorkspace() {
    const account = await Account.create({
      name: "Team workspace",
      createdBy: OWNER_ID,
      createdFromOwner: OWNER_ID,
    });
    await AccountMembership.create({
      account: account._id,
      user: OWNER_ID,
      email: "owner@example.test",
      role: "account_admin",
      status: "active",
    });
    await AccountMembership.create({
      account: account._id,
      user: EDITOR_ID,
      email: "editor@example.test",
      role: "editor",
      status: "active",
    });
    await AccountMembership.create({
      account: account._id,
      user: VIEWER_ID,
      email: "viewer@example.test",
      role: "viewer",
      status: "active",
    });
    const portfolio = await Portfolio.create({
      owner: OWNER_ID,
      account: account._id,
      template: "agent",
      title: "Team site",
      visibility: "private",
      slug: `team-${nonce()}`,
      sections: [{ type: "summary", order: 0, data: { name: "Private" } }],
    });
    return { account, portfolio };
  }

  it("returns 404 for account routes when flag is off", async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "false";
    const res = await request(app).get("/api/accounts");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("ACCOUNT_TEAMS_DISABLED");
  });

  it("lists accounts for the authenticated user", async () => {
    await seedWorkspace();
    const res = await request(app).get("/api/accounts");
    expect(res.status).toBe(200);
    expect(res.body.accounts.length).toBeGreaterThanOrEqual(1);
    expect(res.body.accounts[0]).toMatchObject({
      role: "account_admin",
      features: { adminShell: false },
    });
  });

  it("lets account admins rename their workspace", async () => {
    const { account } = await seedWorkspace();
    const res = await request(app)
      .patch(`/api/accounts/${account._id}`)
      .send({ name: "North Crumb Bakery" });
    expect(res.status).toBe(200);
    expect(res.body.account).toMatchObject({
      id: String(account._id),
      name: "North Crumb Bakery",
      role: "account_admin",
    });
    const stored = await Account.findById(account._id).lean();
    expect(stored.name).toBe("North Crumb Bakery");
  });

  it("rejects workspace rename from non-admins", async () => {
    const { account } = await seedWorkspace();
    mockCurrentUser = {
      _id: EDITOR_ID,
      id: EDITOR_ID,
      role: "customer",
      email: "editor@example.test",
    };
    const res = await request(app)
      .patch(`/api/accounts/${account._id}`)
      .send({ name: "Hijacked" });
    expect(res.status).toBe(403);
  });

  it("exposes features.adminShell for allow-listed workspace accounts", async () => {
    const { account } = await seedWorkspace();
    const prev = process.env.ADMIN_SHELL_ACCOUNT_IDS;
    process.env.ADMIN_SHELL_ACCOUNT_IDS = String(account._id);
    const res = await request(app).get("/api/accounts");
    process.env.ADMIN_SHELL_ACCOUNT_IDS = prev;
    expect(res.status).toBe(200);
    const row = res.body.accounts.find((a) => String(a.id) === String(account._id));
    expect(row?.features).toEqual({ adminShell: true });
  });

  it("does not include super admin in member list", async () => {
    const { account } = await seedWorkspace();
    await AccountMembership.create({
      account: account._id,
      email: process.env.SUPER_ADMIN_EMAIL,
      role: "account_admin",
      status: "invited",
    });
    const res = await request(app).get(`/api/accounts/${account._id}/members`);
    expect(res.status).toBe(200);
    const emails = res.body.members.map((m) => m.email);
    expect(emails).not.toContain(process.env.SUPER_ADMIN_EMAIL);
  });

  it("allows editors and viewers to list members without emails", async () => {
    const { account } = await seedWorkspace();
    await User.findByIdAndUpdate(EDITOR_ID, { name: "Editor Example" });
    await User.findByIdAndUpdate(VIEWER_ID, { name: "Viewer Example" });

    mockCurrentUser = {
      _id: EDITOR_ID,
      id: EDITOR_ID,
      role: "customer",
      email: "editor@example.test",
    };
    const editorRes = await request(app).get(`/api/accounts/${account._id}/members`);
    expect(editorRes.status).toBe(200);
    expect(editorRes.body.members.length).toBeGreaterThanOrEqual(2);
    for (const member of editorRes.body.members) {
      expect(member).toMatchObject({
        role: expect.any(String),
        status: expect.any(String),
        name: expect.any(String),
      });
      expect(member.email).toBeUndefined();
    }

    mockCurrentUser = {
      _id: VIEWER_ID,
      id: VIEWER_ID,
      role: "customer",
      email: "viewer@example.test",
    };
    const viewerRes = await request(app).get(`/api/accounts/${account._id}/members`);
    expect(viewerRes.status).toBe(200);
    expect(viewerRes.body.members.some((m) => m.name === "Viewer Example" && m.role === "viewer")).toBe(
      true
    );
    expect(viewerRes.body.members.every((m) => m.email === undefined)).toBe(true);
  });

  it("returns 403 when listing members for another account or as a non-member", async () => {
    const { account } = await seedWorkspace();
    const other = await Account.create({
      name: "Other workspace",
      createdBy: STRANGER_ID,
      createdFromOwner: STRANGER_ID,
    });
    await AccountMembership.create({
      account: other._id,
      user: STRANGER_ID,
      email: "stranger@example.test",
      role: "account_admin",
      status: "active",
    });

    mockCurrentUser = {
      _id: STRANGER_ID,
      id: STRANGER_ID,
      role: "customer",
      email: "stranger@example.test",
    };
    const crossAccount = await request(app).get(`/api/accounts/${account._id}/members`);
    expect(crossAccount.status).toBe(403);

    mockCurrentUser = {
      _id: "507f1f77bcf86cd799439099",
      id: "507f1f77bcf86cd799439099",
      role: "customer",
      email: `outsider.${nonce()}@example.test`,
    };
    await upsertUser(mockCurrentUser._id, mockCurrentUser.email);
    const outsider = await request(app).get(`/api/accounts/${account._id}/members`);
    expect(outsider.status).toBe(403);
  });

  it("enforces editor vs viewer portfolio permissions at the service layer", async () => {
    const { account, portfolio } = await seedWorkspace();
    const plain = await Portfolio.findById(portfolio._id).lean();

    const editorCheck = await accountAccess.assertPortfolioMutationAccess(
      portfolio._id,
      { _id: EDITOR_ID, role: "customer" }
    );
    expect(editorCheck.ok).toBe(true);

    const viewerCheck = await accountAccess.assertPortfolioMutationAccess(
      portfolio._id,
      { _id: VIEWER_ID, role: "customer" }
    );
    expect(viewerCheck.ok).toBe(false);
    expect(viewerCheck.status).toBe(403);

    expect(
      await accountAccess.canUserViewPortfolio(plain, { _id: VIEWER_ID, role: "customer" })
    ).toBe(true);
    expect(
      await accountAccess.canUserViewPortfolio(plain, { _id: STRANGER_ID, role: "customer" })
    ).toBe(false);

    mockCurrentUser = {
      _id: EDITOR_ID,
      id: EDITOR_ID,
      role: "customer",
      email: "editor@example.test",
    };
    const mine = await request(app)
      .get("/api/portfolios/mine")
      .set("X-Account-Id", String(account._id));
    expect(mine.status).toBe(200);
    expect(mine.body.portfolios.some((p) => String(p._id) === String(portfolio._id))).toBe(true);
  });

  it("allows super admin portfolio mutation access for component writes", async () => {
    const { portfolio } = await seedWorkspace();
    const { buildSuperAdminUser } = require("../superAdmin.service");
    const check = await accountAccess.assertPortfolioMutationAccess(
      portfolio._id,
      buildSuperAdminUser()
    );
    expect(check.ok).toBe(true);
    expect(check.isSuperAdmin).toBe(true);
  });

  it("super admin can list all portfolios through admin endpoint", async () => {
    await seedWorkspace();
    const { buildSuperAdminUser } = require("../superAdmin.service");
    mockCurrentUser = buildSuperAdminUser();
    const res = await request(app).get("/api/portfolios/admin");
    expect(res.status).toBe(200);
    expect(res.body.portfolios.length).toBeGreaterThanOrEqual(1);
  });

  it("returns 400 for malformed accountId path param", async () => {
    const res = await request(app).get("/api/accounts/not-an-object-id/members");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_ACCOUNT_ID");
  });

  it("returns 400 for malformed X-Account-Id on mine", async () => {
    const res = await request(app)
      .get("/api/portfolios/mine")
      .set("X-Account-Id", "not-valid");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_ACCOUNT_ID");
  });

  it("still creates a portfolio when workspace provisioning throws", async () => {
    const provisioning = require("../workspaceProvisioning.service");
    const spy = jest
      .spyOn(provisioning, "attachPortfolioToOwnerWorkspace")
      .mockRejectedValueOnce(new Error("provision failed"));
    const res = await request(app)
      .post("/api/portfolios")
      .send({ template: "agent", title: "Resilient create" });
    expect(res.status).toBe(201);
    expect(res.body.portfolio?._id || res.body.portfolio?.id).toBeTruthy();
    spy.mockRestore();
  });

  it("still signs up when workspace provisioning throws", async () => {
    const provisioning = require("../workspaceProvisioning.service");
    const spy = jest
      .spyOn(provisioning, "ensureOwnerWorkspaceAccount")
      .mockRejectedValueOnce(new Error("provision failed"));
    const email = `resilient.${nonce()}@example.test`;
    const res = await request(app).post("/api/auth/signup").send({
      name: "Resilient Signup",
      username: `res_${nonce()}`,
      email,
      password: "synthetic-password",
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    spy.mockRestore();
  });

  it("labels Workspace accounts for super_admin using the account owner profile", async () => {
    const ownerBusiness = `owner-biz-${nonce()}`;
    await User.findOneAndUpdate(
      { _id: OWNER_ID },
      { $set: { businessName: ownerBusiness } },
      { upsert: false }
    );
    const superBusiness = `super-biz-${nonce()}`;
    const { buildSuperAdminUser } = require("../superAdmin.service");
    mockCurrentUser = {
      ...buildSuperAdminUser(),
      businessName: superBusiness,
      email: "super@example.test",
    };
    const account = await Account.create({
      name: "Workspace",
      createdBy: OWNER_ID,
      createdFromOwner: OWNER_ID,
    });

    const res = await request(app).get("/api/accounts");
    expect(res.status).toBe(200);
    const row = (res.body.accounts || []).find((a) => String(a.id) === String(account._id));
    expect(row?.name).toBe(ownerBusiness);
    expect(row?.name).not.toBe(superBusiness);
    mockCurrentUser = {
      _id: OWNER_ID,
      id: OWNER_ID,
      role: "customer",
      email: "owner@example.test",
    };
  });

  it("links a new portfolio to the owner workspace on dashboard create", async () => {
    const res = await request(app)
      .post("/api/portfolios")
      .send({ template: "agent", title: "Dashboard site" });
    expect(res.status).toBe(201);
    const portfolioId = res.body.portfolio?._id || res.body.portfolio?.id;
    const row = await Portfolio.findById(portfolioId).lean();
    expect(row.account).toBeTruthy();
    const account = await Account.findById(row.account).lean();
    expect(account?.name).toMatch(/'s workspace$/);
  });

  it("creates a workspace on signup without duplicating on repeat attempts", async () => {
    const email = `workspace.${nonce()}@example.test`;
    const username = `ws_${nonce()}`;
    const signup = await request(app).post("/api/auth/signup").send({
      name: "Workspace Signup",
      username,
      email,
      password: "synthetic-password",
    });
    expect(signup.status).toBe(201);
    const user = await User.findOne({ email }).lean();
    const account = await Account.findOne({ createdFromOwner: user._id }).lean();
    expect(account?.name).toBe("Workspace Signup's workspace");

    const duplicate = await request(app).post("/api/auth/signup").send({
      name: "Workspace Signup",
      username: `ws2_${nonce()}`,
      email,
      password: "synthetic-password",
    });
    expect(duplicate.status).toBe(400);
    const accountCount = await Account.countDocuments({ createdFromOwner: user._id });
    expect(accountCount).toBe(1);
  });

  it("does not auto-activate invited membership when the user signs up", async () => {
    const { account } = await seedWorkspace();
    const inviteEmail = `invite.${nonce()}@example.test`;
    const inviteRes = await request(app)
      .post(`/api/accounts/${account._id}/members`)
      .send({ email: inviteEmail, role: "editor" });
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.member.status).toBe("invited");
    expect(inviteRes.body.invite?.inviteLink).toMatch(/\/invite\/accept\?token=/);

    const signup = await request(app).post("/api/auth/signup").send({
      name: "Invited Example",
      username: `inv_${nonce()}`,
      email: inviteEmail,
      password: "synthetic-password",
    });
    expect(signup.status).toBe(201);
    const row = await AccountMembership.findOne({ account: account._id, email: inviteEmail }).lean();
    expect(row?.status).toBe("invited");
    expect(row?.user).toBeFalsy();
  });

  it("accepts a workspace invite only via explicit token", async () => {
    const { account } = await seedWorkspace();
    const inviteEmail = `accept.${nonce()}@example.test`;
    const joiner = await User.findOneAndUpdate(
      { email: inviteEmail },
      {
        username: `acc_${nonce()}`,
        email: inviteEmail,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
        name: "Accept Example",
      },
      { upsert: true, new: true }
    );
    const inviteRes = await request(app)
      .post(`/api/accounts/${account._id}/members`)
      .send({ email: inviteEmail, role: "viewer" });
    const token = tokenFromInviteLink(inviteRes.body.invite.inviteLink);
    mockCurrentUser = {
      _id: joiner._id,
      id: String(joiner._id),
      role: "customer",
      email: inviteEmail,
    };
    const accept = await request(app).post("/api/accounts/invites/accept").send({ token });
    expect(accept.status).toBe(200);
    const row = await AccountMembership.findOne({ account: account._id, email: inviteEmail }).lean();
    expect(row.status).toBe("active");
    expect(String(row.user)).toBe(String(joiner._id));
    const reuse = await request(app).post("/api/accounts/invites/accept").send({ token });
    expect(reuse.status).toBe(404);
  });

  it("rejects invite tokens for the wrong signed-in user", async () => {
    const { account } = await seedWorkspace();
    const inviteEmail = `wrong.${nonce()}@example.test`;
    const inviteRes = await request(app)
      .post(`/api/accounts/${account._id}/members`)
      .send({ email: inviteEmail, role: "editor" });
    const token = tokenFromInviteLink(inviteRes.body.invite.inviteLink);
    mockCurrentUser = {
      _id: STRANGER_ID,
      id: STRANGER_ID,
      role: "customer",
      email: "stranger@example.test",
    };
    const res = await request(app).post("/api/accounts/invites/accept").send({ token });
    expect(res.status).toBe(403);
  });

  it("returns invite immediately when SMTP sendMail never resolves", async () => {
    const emailService = require("../../../shared/services/emailService");
    emailService.isSmtpConfigured.mockReturnValue(true);
    emailService.sendWorkspaceInviteEmail.mockReturnValue(new Promise(() => {}));

    const { account } = await seedWorkspace();
    const inviteEmail = `smtp-hang.${nonce()}@example.test`;
    const started = Date.now();
    const inviteRes = await request(app)
      .post(`/api/accounts/${account._id}/members`)
      .send({ email: inviteEmail, role: "editor" });
    expect(Date.now() - started).toBeLessThan(2500);
    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.invite?.inviteLink).toMatch(/\/invite\/accept\?token=/);

    emailService.isSmtpConfigured.mockReturnValue(false);
    emailService.sendWorkspaceInviteEmail.mockResolvedValue({});
  });

  it("revokes pending invites when the membership is removed", async () => {
    const { account } = await seedWorkspace();
    const inviteEmail = `revoke.${nonce()}@example.test`;
    const inviteRes = await request(app)
      .post(`/api/accounts/${account._id}/members`)
      .send({ email: inviteEmail, role: "editor" });
    const token = tokenFromInviteLink(inviteRes.body.invite.inviteLink);
    const membershipId = inviteRes.body.member.id;
    await request(app).delete(`/api/accounts/${account._id}/members/${membershipId}`);
    await User.findOneAndUpdate(
      { email: inviteEmail },
      {
        username: `revoke_${nonce()}`,
        email: inviteEmail,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
    const joiner = await User.findOne({ email: inviteEmail }).lean();
    mockCurrentUser = {
      _id: joiner._id,
      id: String(joiner._id),
      role: "customer",
      email: inviteEmail,
    };
    const res = await request(app).post("/api/accounts/invites/accept").send({ token });
    expect(res.status).toBe(404);
  });

  it("blocks demoting the last account admin", async () => {
    const { account } = await seedWorkspace();
    const ownerMembership = await AccountMembership.findOne({
      account: account._id,
      user: OWNER_ID,
    });
    const res = await request(app)
      .patch(`/api/accounts/${account._id}/members/${ownerMembership._id}`)
      .send({ role: "editor" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/last account admin/i);
  });

  describe("last-admin guard super-admin exemptions", () => {
    function superAdminActor() {
      const { buildSuperAdminUser } = require("../superAdmin.service");
      return buildSuperAdminUser();
    }

    it("lets super admin demote or remove the sole account admin", async () => {
      const account = await Account.create({
        name: `Solo admin ${nonce()}`,
        createdBy: OWNER_ID,
        createdFromOwner: OWNER_ID,
      });
      const soleAdmin = await AccountMembership.create({
        account: account._id,
        user: OWNER_ID,
        email: "owner@example.test",
        role: "account_admin",
        status: "active",
      });
      mockCurrentUser = superAdminActor();

      const demote = await request(app)
        .patch(`/api/accounts/${account._id}/members/${soleAdmin._id}`)
        .send({ role: "viewer" });
      expect(demote.status).toBe(200);
      expect(demote.body.member.role).toBe("viewer");

      await soleAdmin.updateOne({ role: "account_admin", status: "active" });
      const remove = await request(app).delete(
        `/api/accounts/${account._id}/members/${soleAdmin._id}`
      );
      expect(remove.status).toBe(200);
      const remaining = await AccountMembership.countDocuments({
        account: account._id,
        role: "account_admin",
        status: "active",
      });
      expect(remaining).toBe(0);
    });

    it("lets super admin change or remove a viewer when the org has zero admins", async () => {
      const account = await Account.create({
        name: `No admins ${nonce()}`,
        createdBy: OWNER_ID,
        createdFromOwner: OWNER_ID,
      });
      const viewerMembership = await AccountMembership.create({
        account: account._id,
        user: VIEWER_ID,
        email: "viewer@example.test",
        role: "viewer",
        status: "active",
      });
      mockCurrentUser = superAdminActor();

      const promote = await request(app)
        .patch(`/api/accounts/${account._id}/members/${viewerMembership._id}`)
        .send({ role: "editor" });
      expect(promote.status).toBe(200);
      expect(promote.body.member.role).toBe("editor");

      const remove = await request(app).delete(
        `/api/accounts/${account._id}/members/${viewerMembership._id}`
      );
      expect(remove.status).toBe(200);
    });
  });

  it("denies super admin on admin portfolios when teams flag is off", async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "false";
    const { buildSuperAdminUser } = require("../superAdmin.service");
    mockCurrentUser = buildSuperAdminUser();
    const res = await request(app).get("/api/portfolios/admin");
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Access denied. Insufficient permissions.");
  });

  it("preserves legacy owner-only access when ACCOUNT_TEAMS_ENABLED is false", async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "false";
    const portfolio = await Portfolio.create({
      owner: OWNER_ID,
      template: "agent",
      title: "Legacy",
      visibility: "private",
      slug: `legacy-${nonce()}`,
      sections: [],
    });
    mockCurrentUser = {
      _id: EDITOR_ID,
      id: EDITOR_ID,
      role: "customer",
      email: "editor@example.test",
    };
    const res = await request(app).patch(`/api/portfolios/${portfolio._id}`).send({ title: "Nope" });
    expect(res.status).toBe(403);
  });

  it("maps parallel duplicate invites to 409 with shared-admin flag off", async () => {
    const prevSharedAdmin = process.env.SHARED_ADMIN_API_ENABLED;
    process.env.SHARED_ADMIN_API_ENABLED = "false";
    try {
      const { account } = await seedWorkspace();
      const inviteEmail = `parc.off.${nonce()}@example.test`.toLowerCase();
      const responses = await Promise.all(
        Array.from({ length: 4 }, () =>
          request(app)
            .post(`/api/accounts/${account._id}/members`)
            .send({ email: inviteEmail, role: "viewer" })
        )
      );
      const created = responses.filter((r) => r.status === 201);
      const duplicates = responses.filter((r) => r.status === 409);
      expect(created).toHaveLength(1);
      expect(duplicates).toHaveLength(3);
      expect(responses.some((r) => r.status >= 500)).toBe(false);
      for (const res of duplicates) {
        expect(res.body.code).toBe("already_invited");
        expect(JSON.stringify(res.body)).not.toContain(inviteEmail);
        expect(res.body.error).not.toMatch(/@/);
      }
      const rowCount = await AccountMembership.countDocuments({
        account: account._id,
        email: inviteEmail,
        status: "invited",
      });
      expect(rowCount).toBe(1);
    } finally {
      if (prevSharedAdmin === undefined) delete process.env.SHARED_ADMIN_API_ENABLED;
      else process.env.SHARED_ADMIN_API_ENABLED = prevSharedAdmin;
    }
  });
});