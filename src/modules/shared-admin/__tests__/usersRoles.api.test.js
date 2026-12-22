const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const adminRoutes = require("../../admin/admin.routes");
const accountsRoutes = require("../../account-teams/accounts.routes");
const SharedAdminOrgInvite = require("../models/SharedAdminOrgInvite");
const { hashInviteToken } = require("../../account-teams/accountInvite.service");
const { adminApps } = require("../../marketplace/marketplace.routes");

jest.mock("../../../shared/services/emailService", () => ({
  isSmtpConfigured: jest.fn(() => false),
  sendWorkspaceInviteEmail: jest.fn().mockResolvedValue({}),
}));

jest.mock("../../../shared/middleware/auth", () => {
  const jsonwebtoken = require("jsonwebtoken");
  return (req, res, next) => {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      return res.status(401).json({ error: "Access denied. No token provided." });
    }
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
app.use("/api/accounts", accountsRoutes);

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

  it("returns 401 without auth and 503 module_disabled when SHARED_ADMIN_API_ENABLED is off", async () => {
    process.env.SHARED_ADMIN_API_ENABLED = "false";
    const orgId = new mongoose.Types.ObjectId();
    const unauth = await request(app).get(`/api/admin/orgs/${orgId}`);
    expect(unauth.status).toBe(401);

    const ownerId = new mongoose.Types.ObjectId();
    await User.create({
      _id: ownerId,
      username: `flag_off_${nonce()}`,
      email: `flag_off_${nonce()}@example.test`,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const authed = await request(app)
      .get(`/api/admin/orgs/${orgId}`)
      .set("Authorization", `Bearer ${tokenFor(ownerId)}`);
    expect(authed.status).toBe(503);
    expect(authed.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(authed.body.code).toBe("module_disabled");
    await User.deleteOne({ _id: ownerId });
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
    expect(list.body.items.every((m) => m.emailMasked === undefined || typeof m.emailMasked === "string")).toBe(
      true
    );
    expect(list.body.items.every((m) => typeof m.name === "string")).toBe(true);

    const post = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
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
    expect(demote.status).toBe(409);
    expect(demote.body.code).toBe("last_admin");

    const remove = await request(app)
      .delete(`/api/admin/orgs/${account._id}/members/${adminMembership._id}`)
      .set("Authorization", auth);
    expect(remove.status).toBe(409);
    expect(remove.body.code).toBe("last_admin");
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
        "members:audit",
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

  it("updates org name and manages link-only invites with idempotency", async () => {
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
    expect(invites.status).toBe(200);
    expect(Array.isArray(invites.body.items)).toBe(true);

    const idem = `idem-${nonce()}`;
    const email = `invite.${nonce()}@example.test`;
    const postInvite = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", idem)
      .send({ email, role: "editor" });
    expect(postInvite.status).toBe(201);
    expect(postInvite.body.delivery).toBe("link");
    expect(postInvite.body.channel).toBe("email");
    expect(postInvite.body.acceptUrl).toMatch(/token=/);

    const replay = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", idem)
      .send({ email, role: "editor" });
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.acceptUrl).toBeUndefined();

    const revoke = await request(app)
      .delete(`/api/admin/orgs/${account._id}/invites/${postInvite.body.id}`)
      .set("Authorization", auth);
    expect(revoke.status).toBe(204);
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

  it("creates invites without POST /members", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.invite.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const email = `adapter.${nonce()}@example.test`;

    const blocked = await request(app)
      .post(`/api/admin/orgs/${account._id}/members`)
      .set("Authorization", auth)
      .send({ email, role: "editor" });
    expect(blocked.status).toBe(404);

    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ email, role: "editor" });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
    expect(res.body.email).toBe(email);
    expect(res.body.status).toBe("pending");
    expect(res.body.role).toBe("editor");
  });

  it("rejects super_admin as an assignable role with 422", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ email: `evil.${nonce()}@example.test`, role: "super_admin" });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("role_not_assignable");
  });

  it("accepts invite via /api/admin/invites/accept", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const inviteeId = new mongoose.Types.ObjectId();
    const inviteeEmail = `accept.${nonce()}@example.test`;
    await User.create({
      _id: inviteeId,
      username: `accept_${nonce()}`,
      email: inviteeEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(adminId, `admin.accept.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ email: inviteeEmail, role: "viewer" });
    expect(created.status).toBe(201);
    const token = new URL(created.body.acceptUrl).searchParams.get("token");

    const accept = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", `Bearer ${tokenFor(inviteeId)}`)
      .send({ token });
    expect(accept.status).toBe(200);
    expect(accept.body.status).toBe("active");
    expect(accept.body.role).toBe("viewer");

    const membership = await AccountMembership.findOne({
      account: account._id,
      user: inviteeId,
    }).lean();
    expect(membership.status).toBe("active");
  });

  it("allows many concurrent link invites in one org", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.multi.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const invites = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        request(app)
          .post(`/api/admin/orgs/${account._id}/invites`)
          .set("Authorization", auth)
          .set("Idempotency-Key", `idem-${nonce()}-${i}`)
          .send({ role: "viewer" })
      )
    );
    expect(invites.every((r) => r.status === 201)).toBe(true);
    const ids = new Set(invites.map((r) => r.body.id));
    expect(ids.size).toBe(12);
  });

  it("accepts link invites for any signed-in user", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const joinerId = new mongoose.Types.ObjectId();
    const joinerEmail = `linkjoin.${nonce()}@example.test`;
    await User.create({
      _id: joinerId,
      username: `linkjoin_${nonce()}`,
      email: joinerEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(adminId, `admin.link.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ role: "editor" });
    expect(created.status).toBe(201);
    expect(created.body.channel).toBe("link");
    const token = new URL(created.body.acceptUrl).searchParams.get("token");

    const accept = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", `Bearer ${tokenFor(joinerId)}`)
      .send({ token });
    expect(accept.status).toBe(200);
    expect(accept.body.role).toBe("editor");
  });

  it("accepts phone invites when verified phone matches", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const inviteeId = new mongoose.Types.ObjectId();
    const inviteeEmail = `phone.${nonce()}@example.test`;
    const phone = "+15551234567";
    await User.create({
      _id: inviteeId,
      username: `phone_${nonce()}`,
      email: inviteeEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
      phone,
      phoneVerified: true,
    });
    const { account } = await seedOrg(adminId, `admin.phone.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ phone, role: "viewer" });
    expect(created.status).toBe(201);
    const token = new URL(created.body.acceptUrl).searchParams.get("token");

    const accept = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", `Bearer ${tokenFor(inviteeId)}`)
      .send({ token });
    expect(accept.status).toBe(200);
  });

  it("rejects invite body with both email and phone or invalid phone", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.val.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const both = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ email: `a.${nonce()}@example.test`, phone: "+15550001111", role: "viewer" });
    expect(both.status).toBe(422);

    const badPhone = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ phone: "555-0000", role: "viewer" });
    expect(badPhone.status).toBe(422);
  });

  it("returns 400 for malformed audit cursors", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.cursor.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/members/audit?cursor=not-a-valid-cursor`)
      .set("Authorization", auth);
    expect(res.status).toBe(400);
  });

  it("serializes last-admin demote races", async () => {
    const trials = 20;
    for (let t = 0; t < trials; t += 1) {
      const ownerId = new mongoose.Types.ObjectId();
      const adminB = new mongoose.Types.ObjectId();
      const emailB = `admB.${nonce()}.${t}@example.test`;
      const { account, adminMembership } = await seedOrg(ownerId, `owner.${nonce()}.${t}@example.test`);
      const memB = await AccountMembership.create({
        account: account._id,
        user: adminB,
        email: emailB,
        role: "account_admin",
        status: "active",
      });

      const auth = `Bearer ${tokenFor(ownerId)}`;
      const results = await Promise.all([
        request(app)
          .patch(`/api/admin/orgs/${account._id}/members/${adminMembership._id}`)
          .set("Authorization", auth)
          .send({ role: "viewer" }),
        request(app)
          .patch(`/api/admin/orgs/${account._id}/members/${memB._id}`)
          .set("Authorization", auth)
          .send({ role: "viewer" }),
      ]);
      const codes = results.map((r) => r.status);
      expect(codes.filter((s) => s === 409)).toHaveLength(1);
      expect(codes.filter((s) => s === 200)).toHaveLength(1);
      const remainingAdmins = await AccountMembership.countDocuments({
        account: account._id,
        role: "account_admin",
        status: "active",
      });
      expect(remainingAdmins).toBe(1);
    }
  });

  it(
    "serializes last-admin remove races",
    async () => {
    const trials = 20;
    for (let t = 0; t < trials; t += 1) {
      const ownerId = new mongoose.Types.ObjectId();
      const adminB = new mongoose.Types.ObjectId();
      const emailB = `rmB.${nonce()}.${t}@example.test`;
      const { account, adminMembership } = await seedOrg(ownerId, `ownerrm.${nonce()}.${t}@example.test`);
      const memB = await AccountMembership.create({
        account: account._id,
        user: adminB,
        email: emailB,
        role: "account_admin",
        status: "active",
      });
      const auth = `Bearer ${tokenFor(ownerId)}`;
      const results = await Promise.all([
        request(app)
          .delete(`/api/admin/orgs/${account._id}/members/${adminMembership._id}`)
          .set("Authorization", auth),
        request(app)
          .delete(`/api/admin/orgs/${account._id}/members/${memB._id}`)
          .set("Authorization", auth),
      ]);
      const codes = results.map((r) => r.status);
      expect(codes.filter((s) => s === 409)).toHaveLength(1);
      expect(codes.filter((s) => s === 204)).toHaveLength(1);
      const remainingAdmins = await AccountMembership.countDocuments({
        account: account._id,
        role: "account_admin",
        status: "active",
      });
      expect(remainingAdmins).toBe(1);
    }
  },
    120000
  );

  it("returns 404 invalid_invite (problem+json) for used, revoked, and expired accepts", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const inviteeId = new mongoose.Types.ObjectId();
    const inviteeEmail = `badaccept.${nonce()}@example.test`;
    await User.create({
      _id: inviteeId,
      username: `badaccept_${nonce()}`,
      email: inviteeEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(adminId, `admin.badaccept.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const created = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ email: inviteeEmail, role: "viewer" });
    const token = new URL(created.body.acceptUrl).searchParams.get("token");
    const inviteeAuth = `Bearer ${tokenFor(inviteeId)}`;

    const ok = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", inviteeAuth)
      .send({ token });
    expect(ok.status).toBe(200);

    const reused = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", inviteeAuth)
      .send({ token });
    expect(reused.status).toBe(404);
    expect(reused.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(reused.body.code).toBe("invalid_invite");

    const other = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}-revoke`)
      .send({ role: "viewer" });
    const revokeToken = new URL(other.body.acceptUrl).searchParams.get("token");
    await request(app)
      .delete(`/api/admin/orgs/${account._id}/invites/${other.body.id}`)
      .set("Authorization", auth);
    const revoked = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", inviteeAuth)
      .send({ token: revokeToken });
    expect(revoked.status).toBe(404);
    expect(revoked.body.code).toBe("invalid_invite");

    const expiredInvite = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}-exp`)
      .send({ email: `exp.${nonce()}@example.test`, role: "viewer" });
    const expToken = new URL(expiredInvite.body.acceptUrl).searchParams.get("token");
    await SharedAdminOrgInvite.updateOne(
      { _id: expiredInvite.body.id },
      { $set: { inviteTokenExpiresAt: new Date(Date.now() - 60_000) } }
    );
    const expired = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", inviteeAuth)
      .send({ token: expToken });
    expect(expired.status).toBe(404);
    expect(expired.body.code).toBe("invalid_invite");
  });

  async function assertAccountTeamsMembersInvite({ accountId, adminId, email, flagOn }) {
    process.env.SHARED_ADMIN_API_ENABLED = flagOn ? "true" : "false";
    const auth = `Bearer ${tokenFor(adminId)}`;
    const before = await request(app)
      .get(`/api/accounts/${accountId}/members`)
      .set("Authorization", auth);
    expect(before.status).toBe(200);
    const emailNorm = email.toLowerCase();
    expect(
      before.body.members.some((m) => m.status === "invited" && m.email?.toLowerCase() === emailNorm)
    ).toBe(false);

    const created = await request(app)
      .post(`/api/accounts/${accountId}/members`)
      .set("Authorization", auth)
      .send({ email, role: "editor" });
    expect(created.status).toBe(201);

    expect(created.body.member?.status).toBe("invited");
    expect(created.body.member?.email?.toLowerCase()).toBe(emailNorm);

    const after = await request(app)
      .get(`/api/accounts/${accountId}/members`)
      .set("Authorization", auth);
    expect(after.status).toBe(200);
    const invited = after.body.members.find(
      (m) => String(m.id) === String(created.body.member.id)
    );
    expect(invited?.status).toBe("invited");
    expect(invited?.email?.toLowerCase()).toBe(emailNorm);
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    return invited || created.body.member;
  }

  it("keeps account-teams members list invited rows with flag on or off", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.flag.${nonce()}@example.test`);
    const emailOff = `off.${nonce()}@example.test`;
    const invitedOff = await assertAccountTeamsMembersInvite({
      accountId: account._id,
      adminId,
      email: emailOff,
      flagOn: false,
    });
    const legacyOnly = await SharedAdminOrgInvite.findOne({ org: account._id, email: emailOff });
    expect(legacyOnly).toBeNull();

    const emailOn = `on.${nonce()}@example.test`;
    const invitedOn = await assertAccountTeamsMembersInvite({
      accountId: account._id,
      adminId,
      email: emailOn,
      flagOn: true,
    });
    const linked = await SharedAdminOrgInvite.findOne({
      org: account._id,
      legacyMembershipId: invitedOn.id,
    }).lean();
    expect(linked).toBeTruthy();
    expect(invitedOff.id).not.toEqual(invitedOn.id);
  });

  it("regenerates and updates role on legacy-only pending invites", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.legacy.mut.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const legacyEmail = `legacy.only.${nonce()}@example.test`;
    const legacy = await AccountMembership.create({
      account: account._id,
      email: legacyEmail,
      role: "viewer",
      status: "invited",
      inviteTokenHash: hashInviteToken("old-legacy-token-value"),
      inviteTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    const roleUpdate = await request(app)
      .patch(`/api/admin/orgs/${account._id}/invites/${legacy._id}`)
      .set("Authorization", auth)
      .send({ role: "editor" });
    expect(roleUpdate.status).toBe(200);
    expect(roleUpdate.body.role).toBe("editor");

    const regen = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites/${legacy._id}/regenerate`)
      .set("Authorization", auth);
    expect(regen.status).toBe(200);
    expect(regen.body.acceptUrl).toMatch(/token=/);

    const stale = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", `Bearer ${tokenFor(new mongoose.Types.ObjectId())}`)
      .send({ token: "old-legacy-token-value" });
    expect(stale.status).toBe(404);

    const refreshed = await AccountMembership.findById(legacy._id).lean();
    expect(refreshed.role).toBe("editor");
  });

  it("GET shared-admin invites is read-only and lists both invite sources", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.read.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;

    const legacyEmail = `legacy.${nonce()}@example.test`;
    await AccountMembership.create({
      account: account._id,
      email: legacyEmail,
      role: "viewer",
      status: "invited",
      inviteTokenHash: "abc",
      inviteTokenExpiresAt: new Date(Date.now() + 3600_000),
    });

    const storeEmail = `store.${nonce()}@example.test`;
    await request(app)
      .post(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth)
      .set("Idempotency-Key", `idem-${nonce()}`)
      .send({ email: storeEmail, role: "editor" });

    const membershipBefore = await AccountMembership.countDocuments({ account: account._id });
    const invites = await request(app)
      .get(`/api/admin/orgs/${account._id}/invites`)
      .set("Authorization", auth);
    const membershipAfter = await AccountMembership.countDocuments({ account: account._id });
    expect(invites.status).toBe(200);
    expect(membershipBefore).toBe(membershipAfter);
    expect(invites.body.items.some((i) => i.email === legacyEmail)).toBe(true);
    expect(invites.body.items.some((i) => i.email === storeEmail)).toBe(true);
  });

  it("revokes the same invite from shared-admin or account-teams DELETE", async () => {
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.revoke.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const email = `revokeX.${nonce()}@example.test`;

    const invited = await assertAccountTeamsMembersInvite({
      accountId: account._id,
      adminId,
      email,
      flagOn: true,
    });
    const orgInvite = await SharedAdminOrgInvite.findOne({ legacyMembershipId: invited.id }).lean();
    expect(orgInvite).toBeTruthy();

    const viaSharedAdmin = await request(app)
      .delete(`/api/admin/orgs/${account._id}/invites/${orgInvite._id}`)
      .set("Authorization", auth);
    expect(viaSharedAdmin.status).toBe(204);
    expect(await AccountMembership.findById(invited.id).lean()).toBeNull();

    const email2 = `revokeY.${nonce()}@example.test`;
    const invited2 = await assertAccountTeamsMembersInvite({
      accountId: account._id,
      adminId,
      email: email2,
      flagOn: true,
    });
    const viaAccounts = await request(app)
      .delete(`/api/accounts/${account._id}/members/${invited2.id}`)
      .set("Authorization", auth);
    expect(viaAccounts.status).toBe(200);
    const orgAfter = await SharedAdminOrgInvite.findOne({ legacyMembershipId: invited2.id }).lean();
    expect(orgAfter?.status).not.toBe("pending");
  });

  function tokenFromInviteLink(link) {
    return new URL(link).searchParams.get("token");
  }

  it("invalidates superseded tokens on both accept routes after regenerate", async () => {
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    const adminId = new mongoose.Types.ObjectId();
    const inviteeId = new mongoose.Types.ObjectId();
    const inviteeEmail = `regen.${nonce()}@example.test`;
    await User.create({
      _id: inviteeId,
      username: `regen_${nonce()}`,
      email: inviteeEmail,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(adminId, `admin.regen.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const created = await request(app)
      .post(`/api/accounts/${account._id}/members`)
      .set("Authorization", auth)
      .send({ email: inviteeEmail, role: "viewer" });
    expect(created.status).toBe(201);
    const oldToken = tokenFromInviteLink(created.body.invite.inviteLink);
    const orgInvite = await SharedAdminOrgInvite.findOne({
      legacyMembershipId: created.body.member.id,
    }).lean();
    expect(orgInvite).toBeTruthy();

    const regen = await request(app)
      .post(`/api/admin/orgs/${account._id}/invites/${orgInvite._id}/regenerate`)
      .set("Authorization", auth);
    expect(regen.status).toBe(200);
    const newToken = tokenFromInviteLink(regen.body.acceptUrl);
    const inviteeAuth = `Bearer ${tokenFor(inviteeId)}`;

    const oldAdmin = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", inviteeAuth)
      .send({ token: oldToken });
    expect(oldAdmin.status).toBe(404);
    expect(oldAdmin.body.code).toBe("invalid_invite");

    const oldAccounts = await request(app)
      .post("/api/accounts/invites/accept")
      .set("Authorization", inviteeAuth)
      .send({ token: oldToken });
    expect(oldAccounts.status).toBe(404);
    expect(oldAccounts.body.code).toBe("invalid_invite");

    const newAdmin = await request(app)
      .post("/api/admin/invites/accept")
      .set("Authorization", inviteeAuth)
      .send({ token: newToken });
    expect(newAdmin.status).toBe(200);
  });

  it("maps parallel duplicate account-teams invites to 409 without echoing email", async () => {
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    const adminId = new mongoose.Types.ObjectId();
    const { account } = await seedOrg(adminId, `admin.parc.${nonce()}@example.test`);
    const auth = `Bearer ${tokenFor(adminId)}`;
    const email = `parc.${nonce()}@example.test`.toLowerCase();

    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        request(app)
          .post(`/api/accounts/${account._id}/members`)
          .set("Authorization", auth)
          .send({ email, role: "viewer" })
      )
    );
    const created = responses.filter((r) => r.status === 201);
    const duplicates = responses.filter((r) => r.status === 409);
    expect(created).toHaveLength(1);
    expect(duplicates).toHaveLength(3);
    expect(responses.some((r) => r.status >= 500)).toBe(false);
    for (const res of duplicates) {
      expect(res.body.code).toBe("already_invited");
      expect(JSON.stringify(res.body)).not.toContain(email);
      expect(res.body.error).not.toMatch(/@/);
    }
  });

  it("blocks members audit for viewers", async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const viewerId = new mongoose.Types.ObjectId();
    const email = `viewer.audit.${nonce()}@example.test`;
    await User.create({
      _id: viewerId,
      username: `vieweraudit_${nonce()}`,
      email,
      password: "synthetic-password",
      userKey: `uk_${nonce()}`,
      practiceId: `pid_${nonce()}`,
      role: "customer",
    });
    const { account } = await seedOrg(ownerId, `owner.audit.${nonce()}@example.test`);
    await AccountMembership.create({
      account: account._id,
      user: viewerId,
      email,
      role: "viewer",
      status: "active",
    });
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/members/audit`)
      .set("Authorization", `Bearer ${tokenFor(viewerId)}`);
    expect(res.status).toBe(403);
  });
});