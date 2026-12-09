const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const SharedAdminOrder = require("../models/SharedAdminOrder");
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

describe("shared-admin orders API", () => {
  const savedShared = process.env.SHARED_ADMIN_API_ENABLED;
  const savedOrders = process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED;
  const savedTeams = process.env.ACCOUNT_TEAMS_ENABLED;

  beforeEach(() => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "true";
  });

  afterAll(() => {
    if (savedShared === undefined) delete process.env.SHARED_ADMIN_API_ENABLED;
    else process.env.SHARED_ADMIN_API_ENABLED = savedShared;
    if (savedOrders === undefined) delete process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = savedOrders;
    if (savedTeams === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = savedTeams;
  });

  it("returns 503 when orders module flag is off", async () => {
    process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED = "false";
    const { account, token } = await seedAdminOrg();
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/orders`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("module_disabled");
  });

  it("lists, searches, completes, and patches order status", async () => {
    const { account, token } = await seedAdminOrg();
    const order = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "pending",
      lineItems: [{ name: "Service visit", quantity: 1, unitPriceCents: 12000, lineTotalCents: 12000 }],
      subtotalCents: 12000,
      taxCents: 960,
      totalCents: 12960,
      customerFirstName: "Jane",
      customerLastName: "Doe",
      customerEmail: "jane.doe@example.test",
      customerPhone: "555-0100",
    });

    const list = await request(app)
      .get(`/api/admin/orgs/${account._id}/orders?status=pending`)
      .set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);

    const search = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/search`)
      .set("Authorization", `Bearer ${token}`)
      .send({ q: "jane.doe@example.test" });
    expect(search.status).toBe(200);
    expect(search.body.items[0].customerEmail).toBe("jane.doe@example.test");

    const complete = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/complete`)
      .set("Authorization", `Bearer ${token}`);
    expect(complete.status).toBe(200);
    expect(complete.body.status).toBe("completed");

    const completeAgain = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${order._id}/complete`)
      .set("Authorization", `Bearer ${token}`);
    expect(completeAgain.status).toBe(200);
    expect(completeAgain.body.status).toBe("completed");

    const cancelled = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "cancelled",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const failComplete = await request(app)
      .post(`/api/admin/orgs/${account._id}/orders/${cancelled._id}/complete`)
      .set("Authorization", `Bearer ${token}`);
    expect(failComplete.status).toBe(409);

    const open = await SharedAdminOrder.create({
      org: account._id,
      orderNumber: `ORD-${nonce()}`,
      status: "processing",
      lineItems: [{ name: "Item", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
    });
    const patch = await request(app)
      .patch(`/api/admin/orgs/${account._id}/orders/${open._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "confirmed" });
    expect(patch.status).toBe(200);
    expect(patch.body.status).toBe("confirmed");

    const patchCompleted = await request(app)
      .patch(`/api/admin/orgs/${account._id}/orders/${open._id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "completed" });
    expect(patchCompleted.status).toBe(400);
  });
});