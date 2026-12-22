const crypto = require("crypto");
const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const Account = require("../../account-teams/models/Account");
const AccountMembership = require("../../account-teams/models/AccountMembership");
const User = require("../../../shared/models/User");
const sharedAdminRoutes = require("../sharedAdmin.routes");
const SharedAdminWebhookDelivery = require("../models/SharedAdminWebhookDelivery");
const { setWebhookTransport, resetWebhookTransport } = require("../../public-api/webhookUrls");
const { resetWriteRateLimitsForTests } = require("../integrations/integrationsRateLimit");
const { signAdminPayload } = require("../integrations/adminWebhookSignature");
const { openSecret } = require("../integrations/integrationsCrypto");
const SharedAdminWebhookEndpoint = require("../models/SharedAdminWebhookEndpoint");
const SharedAdminIntegrationsIdempotency = require("../models/SharedAdminIntegrationsIdempotency");
const SharedAdminIntegration = require("../models/SharedAdminIntegration");
const { CREATE_INTEGRATION_OPERATION } = require("../integrations/integrationsIdempotency");
const { processDueDeliveries } = require("../integrations/integrationsDelivery");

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

const ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
const HOOK_URL = "https://hooks.example.test/shared-admin";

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

async function seedOrg(role = "account_admin") {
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
    role,
    status: "active",
  });
  return { userId: adminId, account, token: tokenFor(adminId) };
}

async function createEndpoint(account, token, overrides = {}) {
  const res = await request(app)
    .post(`/api/admin/orgs/${account._id}/webhook-endpoints`)
    .set("Authorization", `Bearer ${token}`)
    .send({
      url: HOOK_URL,
      events: ["integration.connected"],
      ...overrides,
    });
  expect(res.status).toBe(201);
  return res.body;
}

async function flushDeliveries() {
  await processDueDeliveries(50);
}

describe("shared-admin integrations API (#26 webhooks)", () => {
  const saved = {};

  beforeEach(() => {
    saved.teams = process.env.ACCOUNT_TEAMS_ENABLED;
    saved.shared = process.env.SHARED_ADMIN_API_ENABLED;
    saved.integrations = process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "true";
    process.env.PARTNER_CREDENTIALS_KEY = ENCRYPTION_KEY;
    process.env.PARTNER_CREDENTIALS_KEY_VERSION = "1";
    resetWriteRateLimitsForTests();
    resetWebhookTransport();
    setWebhookTransport(async () => ({ status: 200 }));
  });

  afterEach(() => {
    resetWebhookTransport();
    if (saved.teams === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = saved.teams;
    if (saved.shared === undefined) delete process.env.SHARED_ADMIN_API_ENABLED;
    else process.env.SHARED_ADMIN_API_ENABLED = saved.shared;
    if (saved.integrations === undefined) delete process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = saved.integrations;
  });

  it("returns 503 when integrations module flag is off", async () => {
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "false";
    const { account, token } = await seedOrg();
    const res = await request(app)
      .get(`/api/admin/orgs/${account._id}/webhook-endpoints`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("module_disabled");
  });

  it("rejects subscribing to webhook.test", async () => {
    const { account, token } = await seedOrg();
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints`)
      .set("Authorization", `Bearer ${token}`)
      .send({ url: HOOK_URL, events: ["webhook.test"] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("unprocessable_entity");
  });

  it("queues webhook.test delivery (202) with non-PII payload and records attempts", async () => {
    const { account, token } = await seedOrg();
    const created = await createEndpoint(account, token);
    const test = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    expect(test.status).toBe(202);
    expect(test.body.eventType).toBe("webhook.test");
    expect(test.body.lastLatencyMs).toBeNull();
    const deliveries = await SharedAdminWebhookDelivery.find({ org: account._id }).lean();
    expect(deliveries).toHaveLength(1);
    expect(String(deliveries[0].endpointId)).toBe(created.endpoint.id);

    await flushDeliveries();
    const detail = await request(app)
      .get(`/api/admin/orgs/${account._id}/webhook-deliveries/${test.body.id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.lastLatencyMs).toEqual(expect.any(Number));
    expect(detail.body.payload).toMatchObject({
      type: "webhook.test",
      orgId: String(account._id),
      data: {
        endpointId: created.endpoint.id,
        message: "This is a test event.",
      },
    });
    expect(detail.body.attempts).toHaveLength(1);
    expect(detail.body.attempts[0]).toMatchObject({
      attemptNumber: 1,
      trigger: "initial",
      outcome: "delivered",
      httpStatus: 200,
    });
    expect(detail.body.attempts[0].id).toMatch(/^att_/);
    expect(detail.body.attempts[0].latencyMs).toEqual(expect.any(Number));
  });

  it("returns 409 endpoint_disabled when testing a disabled endpoint", async () => {
    const { account, token } = await seedOrg();
    const created = await createEndpoint(account, token, { enabled: false });
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("endpoint_disabled");
  });

  it("rotates signing secret with grace window metadata and dual Admin-Signature v1", async () => {
    const { account, token } = await seedOrg();
    const created = await createEndpoint(account, token);
    const rotated = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/rotate-secret`)
      .set("Authorization", `Bearer ${token}`)
      .send({ gracePeriodSeconds: 3600 });
    expect(rotated.status).toBe(200);
    expect(rotated.body.signingSecret).toMatch(/^whsec_/);
    expect(rotated.body.endpoint.secretRotatedAt).toBeTruthy();
    expect(rotated.body.previousSecretExpiresAt).toBeTruthy();

    const captured = [];
    setWebhookTransport(async (_url, init) => {
      captured.push({ sig: init.headers["Admin-Signature"], rawBody: init.body });
      return { status: 200 };
    });
    const test = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    expect(test.status).toBe(202);
    await flushDeliveries();
    expect(captured.length).toBeGreaterThanOrEqual(1);
    const v1Count = (captured[0].sig.match(/v1=/g) || []).length;
    expect(v1Count).toBe(2);

    const endpoint = await SharedAdminWebhookEndpoint.findById(created.endpoint.id);
    const newSecret = openSecret(endpoint.secretSealed);
    const previousSecret = openSecret(endpoint.previousSecretSealed);
    const t = captured[0].sig.match(/t=(\d+)/)[1];
    const rawBody = captured[0].rawBody;
    const signatures = [...captured[0].sig.matchAll(/v1=([0-9a-f]+)/gi)].map((m) => m[1]);
    expect(signatures).toContain(signAdminPayload(newSecret, t, rawBody));
    expect(signatures).toContain(signAdminPayload(previousSecret, t, rawBody));
  });

  it("rejects webhook URLs that specify a non-443 https port", async () => {
    const { account, token } = await seedOrg();
    const res = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        url: "https://hooks.example.test:8443/hook",
        events: ["integration.connected"],
      });
    expect(res.status).toBe(422);
  });

  it("rejects creating more than 25 webhook endpoints per org", async () => {
    const { account, token } = await seedOrg();
    for (let i = 0; i < 25; i += 1) {
      const created = await createEndpoint(account, token, {
        url: `${HOOK_URL}/${i}`,
        events: ["integration.connected"],
      });
      expect(created.endpoint).toBeTruthy();
    }
    const overflow = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints`)
      .set("Authorization", `Bearer ${token}`)
      .send({ url: `${HOOK_URL}/overflow`, events: ["integration.connected"] });
    expect(overflow.status).toBe(409);
    expect(overflow.body.code).toBe("too_many_webhook_endpoints");
  });

  it("stores inboundWebhookSecret sealed in create-integration idempotency replay", async () => {
    const { account, token } = await seedOrg();
    const idem = `idem-${nonce()}`;
    const body = { provider: "acme", externalRef: "default", apiKey: "key_example_value_01" };
    const first = await request(app)
      .post(`/api/admin/orgs/${account._id}/integrations`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send(body);
    expect(first.status).toBe(201);
    expect(first.body.inboundWebhookSecret).toMatch(/^iwsec_/);
    const stored = await SharedAdminIntegrationsIdempotency.findOne({
      org: account._id,
      operation: CREATE_INTEGRATION_OPERATION,
      idempotencyKey: idem,
    }).lean();
    expect(stored.responseBody.inboundWebhookSecret).toBeUndefined();
    expect(stored.responseBody.inboundWebhookSecretSealed).toBeTruthy();
    const replay = await request(app)
      .post(`/api/admin/orgs/${account._id}/integrations`)
      .set("Authorization", `Bearer ${token}`)
      .set("Idempotency-Key", idem)
      .send(body);
    expect(replay.status).toBe(201);
    expect(replay.body.inboundWebhookSecret).toBe(first.body.inboundWebhookSecret);
    const integrationCount = await SharedAdminIntegration.countDocuments({ org: account._id });
    expect(integrationCount).toBe(1);
  });

  it("returns the exact webhook.test envelope after delivery", async () => {
    const { account, token } = await seedOrg();
    const created = await createEndpoint(account, token);
    const test = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    expect(test.status).toBe(202);
    const before = await SharedAdminWebhookDelivery.findById(test.body.id).lean();
    const sentCreatedAt = before.envelopeSnapshot.createdAt;
    await flushDeliveries();
    const detail = await request(app)
      .get(`/api/admin/orgs/${account._id}/webhook-deliveries/${test.body.id}`)
      .set("Authorization", `Bearer ${token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.payload.createdAt).toBe(sentCreatedAt);
    expect(detail.body.payload.id).toBe(before.envelopeId);
  });

  it("delivers to a webhook URL longer than 500 characters without url_blocked", async () => {
    const { account, token } = await seedOrg();
    const pathPad = "x".repeat(620);
    const longUrl = `https://hooks.example.test/${pathPad}`;
    expect(longUrl.length).toBeGreaterThan(500);
    expect(longUrl.length).toBeLessThanOrEqual(2000);
    const created = await createEndpoint(account, token, { url: longUrl });
    const captured = [];
    setWebhookTransport(async (_url, init) => {
      captured.push(init.body);
      return { status: 200 };
    });
    const test = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    expect(test.status).toBe(202);
    await flushDeliveries();
    const stored = await SharedAdminWebhookDelivery.findById(test.body.id).lean();
    expect(stored.status).toBe("delivered");
    expect(stored.lastError).toBeNull();
    expect(captured[0]).toBeTruthy();
    expect(JSON.parse(captured[0]).type).toBe("webhook.test");
  });

  it("fails delivery at send time when webhook URL uses a non-443 https port", async () => {
    const { account, token } = await seedOrg();
    const created = await createEndpoint(account, token);
    const test = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    expect(test.status).toBe(202);
    await SharedAdminWebhookEndpoint.updateOne(
      { _id: created.endpoint.id },
      { $set: { url: "https://hooks.example.test:8443/shared-admin" } }
    );
    await flushDeliveries();
    const stored = await SharedAdminWebhookDelivery.findById(test.body.id).lean();
    expect(stored.status).toBe("failed");
    expect(stored.lastError).toBe("url_blocked");
  });

  it("redelivers finished webhook.test with envelopeSnapshot body", async () => {
    const { account, token } = await seedOrg();
    const created = await createEndpoint(account, token);
    const test = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    expect(test.status).toBe(202);
    const before = await SharedAdminWebhookDelivery.findById(test.body.id).lean();
    await flushDeliveries();
    const afterFirst = await SharedAdminWebhookDelivery.findById(test.body.id).lean();
    expect(afterFirst.status).toBe("delivered");
    expect(afterFirst.rawBody).toBe("");

    const captured = [];
    setWebhookTransport(async (_url, init) => {
      captured.push(init.body);
      return { status: 200 };
    });
    const redeliver = await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-deliveries/${test.body.id}/redeliver`)
      .set("Authorization", `Bearer ${token}`);
    expect(redeliver.status).toBe(202);
    await flushDeliveries();
    expect(captured.length).toBeGreaterThanOrEqual(1);
    const body = captured[captured.length - 1];
    expect(body).toBeTruthy();
    expect(body.length).toBeGreaterThan(0);
    expect(JSON.parse(body)).toEqual(before.envelopeSnapshot);
  });

  it("rotate-secret with gracePeriodSeconds 0 retires previous secret immediately", async () => {
    const { account, token } = await seedOrg();
    const created = await createEndpoint(account, token);
    await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/rotate-secret`)
      .set("Authorization", `Bearer ${token}`)
      .send({ gracePeriodSeconds: 0 });
    const endpoint = await SharedAdminWebhookEndpoint.findById(created.endpoint.id).lean();
    expect(endpoint.previousSecretSealed).toBeFalsy();
    expect(endpoint.previousSecretExpiresAt).toBeNull();

    const captured = [];
    setWebhookTransport(async (_url, init) => {
      captured.push(init.headers["Admin-Signature"]);
      return { status: 200 };
    });
    await request(app)
      .post(`/api/admin/orgs/${account._id}/webhook-endpoints/${created.endpoint.id}/test`)
      .set("Authorization", `Bearer ${token}`);
    await flushDeliveries();
    const v1Count = (captured[0].match(/v1=/g) || []).length;
    expect(v1Count).toBe(1);
  });
});