const crypto = require("crypto");
const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

jest.mock("../../marketplace/oauth.service", () => ({
  authenticateAccessToken: jest.fn(),
}));

const User = require("../../../shared/models/User");
const { EVENT_CATALOG } = require("../webhookContract");
const { WEBHOOK_EVENT_DESCRIPTIONS } = require("../webhookInspect.service");
const { WebhookEndpoint, WebhookDelivery } = require("../webhookEndpoint.model");
const { encryptSecret } = require("../secretBox");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { authenticateAccessToken } = require("../../marketplace/oauth.service");
const { resetPublicApiRateLimits } = require("../rateLimit");

const ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");

const app = express();
app.use(express.json());
mountMcp(app);

const snapshot = {
  webhookInspect: process.env.FEATURE_MCP_WEBHOOK_INSPECT_ENABLED,
  catalog: process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED,
  readiness: process.env.FEATURE_MCP_READINESS_TOOL_ENABLED,
  accountLimits: process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED,
};

const SENSITIVE_SNIPPETS = ["rawBody", "payload", "whsec_", "secret@example.test", "hooks.example.test/secret"];

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser(label = "owner") {
  const id = nonce();
  return User.create({
    username: `mcp_wh_${label}_${id}`,
    email: `${label}.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
    name: `${label} Example`,
  });
}

function mcpHeaders(secret) {
  return {
    Authorization: `Bearer ${secret}`,
    Accept: "application/json, text/event-stream",
  };
}

function walkTools(node) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node.tools) && node.tools.length > 0 && node.tools[0]?.name) {
    return node.tools;
  }
  for (const value of Object.values(node)) {
    const found = walkTools(value);
    if (found) return found;
  }
  return null;
}

function parseToolsList(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  const tools = walkTools(root);
  if (!tools) throw new Error("tools/list did not include tools array");
  return tools.map((tool) => ({
    name: tool.name,
    schema: JSON.stringify(tool.inputSchema || {}),
  }));
}

async function toolsList(secret) {
  return request(app)
    .post("/api/mcp")
    .set(mcpHeaders(secret))
    .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
}

async function callTool(secret, name, arguments_ = {}) {
  return request(app)
    .post("/api/mcp")
    .set(mcpHeaders(secret))
    .send({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name, arguments: arguments_ },
    });
}

function toolCallText(res) {
  return JSON.stringify(res.body);
}

function parseToolPayload(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  const walk = (node) => {
    if (!node || typeof node !== "object") return null;
    if (typeof node.text === "string") {
      try {
        const parsed = JSON.parse(node.text);
        if (parsed && typeof parsed === "object") return parsed;
      } catch (_err) {
        return node.text;
      }
    }
    for (const value of Object.values(node)) {
      const found = walk(value);
      if (found) return found;
    }
    return null;
  };
  return walk(root);
}

function resetFeatureFlags() {
  delete process.env.FEATURE_MCP_WEBHOOK_INSPECT_ENABLED;
  delete process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED;
  delete process.env.FEATURE_MCP_READINESS_TOOL_ENABLED;
  delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
}

async function createWebhookEndpoint(user, { installationId = null } = {}) {
  const sealed = encryptSecret(`whsec_${crypto.randomBytes(12).toString("base64url")}`);
  return WebhookEndpoint.create({
    userId: user._id,
    url: "https://hooks.example.test/inbound",
    events: ["lead.captured"],
    keyVersion: sealed.keyVersion,
    ciphertext: sealed.ciphertext,
    iv: sealed.iv,
    authTag: sealed.authTag,
    secretLast4: "z9x8",
    installationId,
  });
}

async function seedDeliveries(endpoint, user, count) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    rows.push({
      endpointId: endpoint._id,
      userId: user._id,
      eventId: `evt_${nonce()}_${i}`,
      type: "lead.captured",
      rawBody: JSON.stringify({
        type: "lead.captured",
        data: { email: "secret@example.test", url: "https://hooks.example.test/secret-path" },
      }),
      status: i % 2 === 0 ? "delivered" : "failed",
      attempts: i + 1,
      lastStatusCode: 200,
      nextAttemptAt: new Date(),
    });
  }
  await WebhookDelivery.insertMany(rows);
}

describe("MCP webhook inspect tools", () => {
  beforeEach(() => {
    process.env.PARTNER_CREDENTIALS_KEY = ENCRYPTION_KEY;
    process.env.PARTNER_CREDENTIALS_KEY_VERSION = "1";
    resetPublicApiRateLimits();
    authenticateAccessToken.mockReset();
    resetFeatureFlags();
  });

  afterEach(() => {
    resetPublicApiRateLimits();
    authenticateAccessToken.mockReset();
    if (snapshot.webhookInspect === undefined) delete process.env.FEATURE_MCP_WEBHOOK_INSPECT_ENABLED;
    else process.env.FEATURE_MCP_WEBHOOK_INSPECT_ENABLED = snapshot.webhookInspect;
    if (snapshot.catalog === undefined) delete process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED = snapshot.catalog;
    if (snapshot.readiness === undefined) delete process.env.FEATURE_MCP_READINESS_TOOL_ENABLED;
    else process.env.FEATURE_MCP_READINESS_TOOL_ENABLED = snapshot.readiness;
    if (snapshot.accountLimits === undefined) delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
    else process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED = snapshot.accountLimits;
  });

  describe("FEATURE_MCP_WEBHOOK_INSPECT_ENABLED=false", () => {
    it.each([
      ["list_webhook_event_types", "list_webhook_event_types"],
      ["list_webhook_deliveries", "list_webhook_deliveries"],
    ])("does not register %s when flag is off", async (_label, toolName) => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "WhOff" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).not.toContain(toolName);

      const res = await callTool(key.secret, toolName, { endpointId: new mongoose.Types.ObjectId().toString() });
      expect(res.status).toBe(200);
      expect(toolCallText(res).toLowerCase()).toMatch(/unknown|not found|invalid/i);
    });

    it("keeps tools/list stable when webhook inspect flag is off", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "Parity" });
      const first = parseToolsList(await toolsList(key.secret));
      const second = parseToolsList(await toolsList(key.secret));
      expect(first).toEqual(second);
    });
  });

  describe("FEATURE_MCP_WEBHOOK_INSPECT_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_MCP_WEBHOOK_INSPECT_ENABLED = "true";
    });

    it("list_webhook_event_types returns all catalog events with descriptions", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "Events" });
      const payload = parseToolPayload(await callTool(key.secret, "list_webhook_event_types"));
      expect(payload.events).toHaveLength(6);
      expect(payload.events.map((row) => row.type)).toEqual([...EVENT_CATALOG]);
      for (const row of payload.events) {
        expect(row.description).toBe(WEBHOOK_EVENT_DESCRIPTIONS[row.type]);
        expect(typeof row.description).toBe("string");
        expect(row.description.length).toBeGreaterThan(10);
      }
      const text = JSON.stringify(payload);
      for (const snippet of SENSITIVE_SNIPPETS) {
        expect(text).not.toContain(snippet);
      }
    });

    it("list_webhook_deliveries returns presentDelivery fields only and respects limit", async () => {
      const user = await createUser();
      const endpoint = await createWebhookEndpoint(user);
      await seedDeliveries(endpoint, user, 25);

      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "Deliveries" });
      const payload = parseToolPayload(
        await callTool(key.secret, "list_webhook_deliveries", {
          endpointId: endpoint._id.toString(),
          limit: 5,
        })
      );
      expect(payload.deliveries).toHaveLength(5);
      const allowedKeys = new Set([
        "id",
        "eventId",
        "type",
        "status",
        "attempts",
        "lastStatusCode",
        "nextAttemptAt",
        "createdAt",
      ]);
      for (const row of payload.deliveries) {
        expect(Object.keys(row).sort()).toEqual([...allowedKeys].sort());
      }
      const text = JSON.stringify(payload);
      for (const snippet of SENSITIVE_SNIPPETS) {
        expect(text).not.toContain(snippet);
      }
    });

    it("defaults limit to 20 deliveries", async () => {
      const user = await createUser();
      const endpoint = await createWebhookEndpoint(user);
      await seedDeliveries(endpoint, user, 30);
      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "DefaultLimit" });
      const payload = parseToolPayload(
        await callTool(key.secret, "list_webhook_deliveries", { endpointId: endpoint._id.toString() })
      );
      expect(payload.deliveries).toHaveLength(20);
    });

    it("returns not_found for another user's endpoint", async () => {
      const owner = await createUser("owner");
      const stranger = await createUser("stranger");
      const endpoint = await createWebhookEndpoint(owner);
      const key = await createKey({ userId: stranger._id, scopes: ["webhooks:write"], name: "Foreign" });
      const res = await callTool(key.secret, "list_webhook_deliveries", {
        endpointId: endpoint._id.toString(),
      });
      expect(toolCallText(res)).toContain("not_found");
    });

    it("returns not_found for cross-installation endpoints", async () => {
      const user = await createUser();
      const installationA = new mongoose.Types.ObjectId();
      const installationB = new mongoose.Types.ObjectId();
      const endpoint = await createWebhookEndpoint(user, { installationId: installationA });

      authenticateAccessToken.mockResolvedValue({
        user,
        scopes: ["webhooks:write"],
        installation: { _id: installationB, appId: new mongoose.Types.ObjectId(), siteId: new mongoose.Types.ObjectId() },
      });

      const res = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_cross_install",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "list_webhook_deliveries",
            arguments: { endpointId: endpoint._id.toString() },
          },
        });

      expect(JSON.stringify(res.body)).toContain("not_found");
    });

    it("requires webhooks:write scope", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "NoScope" });
      const text = toolCallText(await callTool(key.secret, "list_webhook_event_types"));
      expect(text).toContain("insufficient_scope");
      expect(text).toContain("webhooks:write");
    });
  });
});