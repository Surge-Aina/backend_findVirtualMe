const express = require("express");
const request = require("supertest");

jest.mock("../../marketplace/oauth.service", () => ({
  authenticateAccessToken: jest.fn(),
}));
jest.mock("../../payments/subscription-access.service", () => ({
  getActiveSubscriptionForUser: jest.fn().mockResolvedValue(null),
}));

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { authenticateAccessToken } = require("../../marketplace/oauth.service");
const { getActiveSubscriptionForUser } = require("../../payments/subscription-access.service");
const { resetPublicApiRateLimits } = require("../rateLimit");

const app = express();
app.use(express.json());
mountMcp(app);

const FORBIDDEN_SNIPPETS = [
  '"email"',
  '"phone"',
  '"name"',
  "userId",
  "stripeCustomer",
  "subscriptionId",
  "paymentIntent",
  "owner@",
];

const snapshot = {
  accountLimits: process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED,
  onboarding: process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED,
  siteTools: process.env.MCP_SITE_TOOLS_ENABLED,
};

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser(label = "owner") {
  const id = nonce();
  return User.create({
    username: `mcp_lim_${label}_${id}`,
    email: `${label}.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
    name: `${label} Sensitive Name`,
    stripeCustomerId: `cus_test_${id}`,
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
    description: tool.description || "",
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
  delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
  delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
  delete process.env.MCP_SITE_TOOLS_ENABLED;
}

describe("MCP get_account_limits", () => {
  afterEach(() => {
    resetPublicApiRateLimits();
    getActiveSubscriptionForUser.mockReset();
    getActiveSubscriptionForUser.mockResolvedValue(null);
    authenticateAccessToken.mockReset();
    if (snapshot.accountLimits === undefined) delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
    else process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED = snapshot.accountLimits;
    if (snapshot.onboarding === undefined) delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = snapshot.onboarding;
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
  });

  describe("FEATURE_MCP_ACCOUNT_LIMITS_ENABLED=false", () => {
    beforeEach(() => {
      resetFeatureFlags();
    });

    it.each([
      ["unset", undefined],
      ["false", "false"],
      ["TRUE", "TRUE"],
    ])("does not register get_account_limits when flag is %s", async (_label, value) => {
      if (value === undefined) delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
      else process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED = value;

      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "LimOff" });
      const listed = await toolsList(key.secret);
      expect(listed.status).toBe(200);
      expect(parseToolsList(listed).map((t) => t.name)).not.toContain("get_account_limits");

      const res = await callTool(key.secret, "get_account_limits");
      expect(res.status).toBe(200);
      expect(toolCallText(res).toLowerCase()).toMatch(/unknown|not found|invalid/i);
    });

    it("keeps tools/list identical across two list calls when flag is off", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Parity" });
      const first = parseToolsList(await toolsList(key.secret));
      const second = parseToolsList(await toolsList(key.secret));
      expect(first).toEqual(second);
    });
  });

  describe("FEATURE_MCP_ACCOUNT_LIMITS_ENABLED=true", () => {
    beforeEach(() => {
      resetFeatureFlags();
      process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED = "true";
    });

    it("returns free plan limits with accurate counts and no PII", async () => {
      const user = await createUser();
      await Portfolio.create({
        owner: user._id,
        slug: `lim-${nonce()}`,
        title: "Only Site",
        template: "agent",
        visibility: "private",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "FreeLim" });

      const listed = await toolsList(key.secret);
      const tool = parseToolsList(listed).find((t) => t.name === "get_account_limits");
      expect(tool).toBeDefined();
      expect(tool.schema).toContain('"properties":{}');
      expect(tool.schema).not.toContain("required");

      const res = await callTool(key.secret, "get_account_limits");
      const payload = parseToolPayload(res);
      expect(payload).toMatchObject({
        plan: "free",
        portfolioCount: 1,
        portfolioLimit: 1,
        remaining: 0,
        canCreateSite: false,
        versionsPerSiteMax: 20,
      });
      expect(Object.keys(payload).sort()).toEqual(
        [
          "canCreateSite",
          "plan",
          "portfolioCount",
          "portfolioLimit",
          "remaining",
          "versionsPerSiteMax",
        ].sort()
      );
      const text = JSON.stringify(payload);
      for (const snippet of FORBIDDEN_SNIPPETS) {
        expect(text).not.toContain(snippet);
      }
      expect(text).not.toContain(String(user._id));
    });

    it("returns unlimited quotas for subscribed accounts", async () => {
      getActiveSubscriptionForUser.mockResolvedValue({
        subscriptionType: "pro",
        status: "active",
      });
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "ProLim" });

      const res = await callTool(key.secret, "get_account_limits");
      const payload = parseToolPayload(res);
      expect(payload).toMatchObject({
        plan: "pro",
        portfolioCount: 0,
        portfolioLimit: null,
        remaining: null,
        canCreateSite: true,
        versionsPerSiteMax: 20,
      });
    });

    it("requires sites:read scope", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "NoRead" });
      const res = await callTool(key.secret, "get_account_limits");
      expect(toolCallText(res)).toContain("insufficient_scope");
      expect(toolCallText(res)).toContain("sites:read");
    });

    it("allows site-scoped OAuth keys to read account quotas without other site IDs", async () => {
      const owner = await createUser("scoped");
      const pinned = await Portfolio.create({
        owner: owner._id,
        slug: `pin-lim-${nonce()}`,
        title: "Pinned",
        template: "agent",
        visibility: "public",
      });
      await Portfolio.create({
        owner: owner._id,
        slug: `other-lim-${nonce()}`,
        title: "Other",
        template: "agent",
        visibility: "private",
      });

      authenticateAccessToken.mockResolvedValue({
        user: owner,
        scopes: ["sites:read"],
        installation: { _id: pinned._id, appId: "app_test", siteId: pinned._id },
      });

      const res = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_limits_pinned",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "get_account_limits", arguments: {} },
        });

      const payload = parseToolPayload(res);
      expect(payload).toMatchObject({
        plan: "free",
        portfolioCount: 2,
        portfolioLimit: 1,
        remaining: 0,
        canCreateSite: false,
        versionsPerSiteMax: 20,
      });
      const text = JSON.stringify(payload);
      expect(text).not.toContain(pinned._id.toString());
      expect(text).not.toContain("Pinned");
      expect(text).not.toContain("slug");
    });
  });
});