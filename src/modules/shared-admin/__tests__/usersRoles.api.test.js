const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const adminRoutes = require("../../admin/admin.routes");
const { adminApps } = require("../../marketplace/marketplace.routes");

jest.mock("../../../shared/services/emailService", () => ({
  isSmtpConfigured: jest.fn(() => false),
  sendWorkspaceInviteEmail: jest.fn().mockResolvedValue({}),
}));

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
app.use("/api/admin", adminRoutes);
app.use("/api/admin", sharedAdminRoutes);
app.use("/api/admin/apps", adminApps);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function tokenFor(userId, role = "customer") {
  return jwt.sign({ id: String(userId), role }, process.env.JWT_SECRET, { expiresIn: "1h" });
}

async function seedOrg(adminId, adminEmail) {
  const account = await Account.create({
    name: "Workspace",
    createdFromOwner: adminId,
    createdBy: adminId,
  });
  const adminMembership = await AccountMembership.create({
    account: account._id,
    user: adminId,
    email: adminEmail,
    role: "account_admin",
    status: "active",
  });
  return { account, adminMembership };
}

describe("shared-admin users & roles API", () => {
  const savedShared = process.env.SHARED_ADMIN_API_ENABLED;
  const savedTeams = process.env.ACCOUNT_TEAMS_ENABLED;

  beforeEach(() => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
  });

  afterAll(() => {
    if (savedShared === undefined) delete process.env.SHARED_ADMIN_API_ENABLED;
    else process.env.SHARED_ADMIN_API_ENABLED = savedShared;
    if (savedTeams === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = savedTeams;
  });

  it("returns 503 module_disabled on /orgs when SHARED_ADMIN_API_ENABLED is off", async () => {
    process.env.SHARED_ADMIN_API_ENABLED = "false";
    const res = await request(app).get(`/api/admin/orgs/${new mongoose.Types.ObjectId()}`);
    expect(res.status).toBe(503);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(res.body.code).toBe("module_disabled");
  });

  it("does not intercept /api/admin/apps when SHARED_ADMIN_API_ENABLED is off", async () => {
    process.env.SHARED_ADMIN_API_ENABLED = "false";
    const apps = await request(app).get("/api/admin/apps");
    expect(apps.status).toBe(401);
    const unknown = await request(app).get("/api/admin/unknown-shared-admin-path");
    expect(unknown.status).toBe(404);
  });

  it("allows viewers to read members and blocks mutations", async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const viewerId = new mongoose.Types.ObjectId();
    const email = `viewer.${nonce()}@example.test`;
    await User.create({
      _id: viewerId,
      username: `viewer_${nonce()}`,
      email,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(ownerId, `owner.${nonce()}@example.test`);
    await AccountMembership.create({
      account: account._id,
      user: viewerId,
      email,
      role: "viewer",
      status: "active",
    });

    const auth = `Bearer ${tokenFor(viewerId)}`;
    const list = await request(app)
      .get(`/api/admin/orgs/${account._id}/members`)
      .set("Authorization", auth);
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThanOrEqual(1);
    expect(list.body.items.every((m) => m.email === undefined)).toBe(true);
    expect(list.body.items.every((m) => typeof m.name === "string")).toBe(true);

    const post = await request(app)
      .post(`/api/admin/orgs/${account._id}/members`)
      .set("Authorization", auth)
      .send({ email: `new.${nonce()}@example.test`, role: "editor" });
    expect(post.status).toBe(403);
    expect(post.headers["content-type"]).toMatch(/application\/problem\+json/);
  });

  it("blocks cross-org member access", async () => {
    const adminA = new mongoose.Types.ObjectId();
    const adminB = new mongoose.Types.ObjectId();
    const { account: orgA, adminMembership } = await seedOrg(
      adminA,
      `admina.${nonce()}@example.test`
    );
    const { account: orgB } = await seedOrg(adminB, `adminb.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminA)}`;

    const cross = await request(app)
      .patch(`/api/admin/orgs/${orgB._id}/members/${adminMembership._id}`)
      .set("Authorization", auth)
      .send({ role: "viewer" });
    expect(cross.status).toBe(404);

    const wrongOrgList = await request(app)
      .get(`/api/admin/orgs/${orgB._id}/members`)
      .set("Authorization", auth);
    expect(wrongOrgList.status).toBe(404);
  });

  it("prevents removing or demoting the last account admin", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const email = `solo.${nonce()}@example.test`;
    const { account, adminMembership } = await seedOrg(adminId, email);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const demote = await request(app)
      .patch(`/api/admin/orgs/${account._id}/members/${adminMembership._id}`)
      .set("Authorization", auth)
      .send({ role: "editor" });
    expect(demote.status).toBe(400);
    expect(demote.body.detail).toMatch(/last account admin/i);

    const remove = await request(app)
      .delete(`/api/admin/orgs/${account._id}/members/${adminMembership._id}`)
      .set("Authorization", auth);
    expect(remove.status).toBe(400);
    expect(remove.body.detail).toMatch(/last account admin/i);
  });

  it("returns caller permissions for viewer vs account_admin", async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const viewerId = new mongoose.Types.ObjectId();
    const viewerEmail = `viewer.perm.${nonce()}@example.test`;
    await User.create({
      _id: viewerId,
      username: `viewerperm_${nonce()}`,
      email: viewerEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(ownerId, `owner.perm.${nonce()}@example.test`);
    await AccountMembership.create({
      account: account._id,
      user: viewerId,
      email: viewerEmail,
      role: "viewer",
      status: "active",
    });

    const viewerRes = await request(app)
      .get(`/api/admin/orgs/${account._id}/me/permissions`)
      .set("Authorization", `Bearer ${tokenFor(viewerId)}`);
    expect(viewerRes.status).toBe(200);
    expect(viewerRes.body.permissions).toEqual(
      expect.arrayContaining(["org:read", "members:read", "roles:read", "orders:read"])
    );
    expect(viewerRes.body.permissions).not.toContain("members:invite");
    expect(viewerRes.body.permissions).not.toContain("orders:create");

    const adminRes = await request(app)
      .get(`/api/admin/orgs/${account._id}/me/permissions`)
      .set("Authorization", `Bearer ${tokenFor(ownerId)}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.permissions).toEqual(
      expect.arrayContaining([
        "org:read",
        "org:update",
        "members:read",
        "members:invite",
        "members:update_role",
        "members:remove",
        "roles:read",
        "invites:read",
        "invites:revoke",
        "orders:read",
        "orders:create",
        "orders:update",
        "orders:cancel",
        "orders:refund",
        "orders:delete",
      ])
    );
  });

  it("updates org name for account_admin and returns 501 for invite endpoints", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.org.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const patch = await request(app)
      .patch(`/api/admin/orgs/${account._id}`)
      .set("Authorization", auth)
      .send({ name: "Renamed workspace" });
    expect(patch.status).toBe(200);
    expect(patch.body.name).toBe("Renamed workspace");
    expect(patch.body.callerRole).toBe("account_admin");

    const invites = await request(app)
      .get(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth);
    expect(invites.status).toBe(501);
    expect(invites.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(invites.body.code).toBe("not_implemented");

    const postInvite = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .send({ email: `invite.${nonce()}@example.test`, role: "editor" });
    expect(postInvite.status).toBe(501);
    expect(postInvite.body.code).toBe("not_implemented");

    const revoke = await request(app)
      .delete(`/api/admin/orgs/${account._id}/invites/${new mongoose.Types.ObjectId()}`)
      .set("Authorization", auth);
    expect(revoke.status).toBe(501);
  });

  it("forbids org update and invite read for viewers", async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const viewerId = new mongoose.Types.ObjectId();
    const email = `viewer.org.${nonce()}@example.test`;
    await User.create({
      _id: viewerId,
      username: `viewerorg_${nonce()}`,
      email,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(ownerId, `owner.org.${nonce()}@example.test`);
    await AccountMembership.create({
      account: account._id,
      user: viewerId,
      email,
      role: "viewer",
      status: "active",
    });
    const auth = `Bearer ${tokenFor(viewerId)}`;

    const patch = await request(app)
      .patch(`/api/admin/orgs/${account._id}`)
      .set("Authorization", auth)
      .send({ name: "Nope" });
    expect(patch.status).toBe(403);

    const invites = await request(app)
      .get(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth);
    expect(invites.status).toBe(403);
  });

  it("creates invited members when addMemberByEmail returns { member, invite }", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.invite.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const email = `adapter.${nonce()}@example.test`;

    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/members`)
      .set("Authorization", auth)
      .send({ email, role: "editor" });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
    expect(res.body.email).toBe(email);
    expect(res.body.status).toBe("invited");
    expect(res.body.role).toBe("editor");
  });

  it("rejects super_admin as an assignable role", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/members`)
      .set("Authorization", auth)
      .send({ email: `evil.${nonce()}@example.test`, role: "super_admin" });
    expect(res.status).toBe(400);
  });
});