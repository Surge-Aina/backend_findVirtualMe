const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminCustomer = require("../models/SharedAdminCustomer");
const sharedAdminRoutes = require("../sharedAdmin.routes");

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

async function seedAdminOrg() {
  const adminId = new mongoose.Types.ObjectId();
  const email = `admin.${nonce()}@example.test`;
  await User.create({
    _id: adminId,
    username: `admin_${nonce()}`,
    email,
    password: "synthetic-password",
    userKey: `uk_${nonce()}`,
    practiceId: `pid_${nonce()}`,
    role: "customer",
  });
  const account = await Account.create({
    name: "Workspace",
    createdBy: adminId,
    createdFromOwner: adminId,
  });
  await AccountMembership.create({
    account: account._id,
    user: adminId,
    email,
    role: "account_admin",
    status: "active",
  });
  return { adminId, account, token: tokenFor(adminId) };
}

describe("shared-admin customers API", () => {
  const savedShared = process.env.SHARED_ADMIN_API_ENABLED;
  const savedCustomers = process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED;
  const savedTeams = process.env.ACCOUNT_TEAMS_ENABLED;

  beforeEach(() => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = "true";
  });

  afterAll(() => {
    if (savedShared === undefined) delete process.env.SHARED_ADMIN_API_ENABLED;
    else process.env.SHARED_ADMIN_API_ENABLED = savedShared;
    if (savedCustomers === undefined) delete process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = savedCustomers;
    if (savedTeams === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = savedTeams;
  });

  it("returns 503 when customers module flag is off", async () => {
    process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = "false";
    const { account, token } = await seedAdminOrg();
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("module_disabled");
  });

  it("creates, lists, updates, and deletes a customer", async () => {
    const { account, token } = await seedAdminOrg();
    const create = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        firstName: "Jane",
        lastName: "Doe",
        email: "jane.doe@example.test",
        phone: "555-0100",
        company: "North Studio",
        notes: "VIP",
      });
    expect(create.status).toBe(201);
    expect(create.body.firstName).toBe("Jane");
    expect(create.body.company).toBe("North Studio");

    const list = await request(app)
      .post(`/api/admin/orgs/${account._id}/customers/search`)
      .set("Authorization", `Bearer ${token}`)
      .send({ q: "Jane" });
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);

    const id = create.body.id;
    const patch = await request(app)
      .patch(`/api/admin/orgs/${account._id}/customers/${id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ firstName: "Jane", lastName: "Doe", company: "North Studio LLC" });
    expect(patch.status).toBe(200);
    expect(patch.body.company).toBe("North Studio LLC");

    const del = await request(app)
      .delete(`/api/admin/orgs/${account._id}/customers/${id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(del.status).toBe(204);
    const remaining = await SharedAdminCustomer.countDocuments({ org: account._id });
    expect(remaining).toBe(0);
  });
});