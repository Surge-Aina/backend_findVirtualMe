const express = require("express");
const request = require("supertest");

jest.mock("../../marketplace/oauth.service", () => ({
  authenticateAccessToken: jest.fn(),
}));

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const { ALLOWED_THEMES } = require("../../portfolios/agentPortfolioGenerator.service");
const { UNIFIED_SITE_TEMPLATES } = require("../../portfolios/models/componentRegistry");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { authenticateAccessToken } = require("../../marketplace/oauth.service");
const { DEFAULT_THEME_ID } = require("../catalogTools.service");
const { resetPublicApiRateLimits } = require("../rateLimit");

const app = express();
app.use(express.json());
mountMcp(app);

const FORBIDDEN_SNIPPETS = ['"email"', '"phone"', "userId", "owner@"];

const snapshot = {
  catalog: process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED,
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
    username: `mcp_cat_${label}_${id}`,
    email: `${label}.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
    name: `${label} Sensitive`,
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
  delete process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED;
  delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
  delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
  delete process.env.MCP_SITE_TOOLS_ENABLED;
}

describe("MCP catalog tools", () => {
  afterEach(() => {
    resetPublicApiRateLimits();
    authenticateAccessToken.mockReset();
    if (snapshot.catalog === undefined) delete process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED = snapshot.catalog;
    if (snapshot.accountLimits === undefined) delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
    else process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED = snapshot.accountLimits;
    if (snapshot.onboarding === undefined) delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = snapshot.onboarding;
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
  });

  describe("FEATURE_MCP_CATALOG_TOOLS_ENABLED=false", () => {
    beforeEach(() => resetFeatureFlags());

    it.each([
      ["list_themes", "list_themes"],
      ["list_templates", "list_templates"],
    ])("does not register %s when flag is off", async (toolName) => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "CatOff" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).not.toContain(toolName);

      const res = await callTool(key.secret, toolName);
      expect(res.status).toBe(200);
      expect(toolCallText(res).toLowerCase()).toMatch(/unknown|not found|invalid/i);
    });

    it("keeps tools/list stable when catalog flag is off", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Parity" });
      const first = parseToolsList(await toolsList(key.secret));
      const second = parseToolsList(await toolsList(key.secret));
      expect(first).toEqual(second);
    });
  });

  describe("FEATURE_MCP_CATALOG_TOOLS_ENABLED=true", () => {
    beforeEach(() => {
      resetFeatureFlags();
      process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED = "true";
    });

    it("list_themes returns presets and default without PII", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Themes" });
      const payload = parseToolPayload(await callTool(key.secret, "list_themes"));
      expect(payload.defaultThemeId).toBe(DEFAULT_THEME_ID);
      expect(payload.themeIds).toEqual([...ALLOWED_THEMES]);
      expect(payload.themeIds).toHaveLength(9);
      const text = JSON.stringify(payload);
      for (const snippet of FORBIDDEN_SNIPPETS) {
        expect(text).not.toContain(snippet);
      }
      expect(text).not.toContain(String(user._id));
    });

    it("list_templates returns unified templates without site data", async () => {
      const user = await createUser();
      await Portfolio.create({
        owner: user._id,
        slug: `sec-${nonce()}`,
        title: "Secret Site",
        template: "agent",
        visibility: "private",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Tmpl" });
      const payload = parseToolPayload(await callTool(key.secret, "list_templates"));
      expect(payload.templates.map((t) => t.id).sort()).toEqual([...UNIFIED_SITE_TEMPLATES].sort());
      const text = JSON.stringify(payload);
      expect(text).not.toContain("Secret Site");
      expect(text).not.toContain(String(user._id));
      for (const snippet of FORBIDDEN_SNIPPETS) {
        expect(text).not.toContain(snippet);
      }
    });

    it("requires sites:read scope", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "NoRead" });
      expect(toolCallText(await callTool(key.secret, "list_themes"))).toContain("insufficient_scope");
    });

    it("allows site-scoped keys without leaking site ids", async () => {
      const owner = await createUser("scoped");
      const pinned = await Portfolio.create({
        owner: owner._id,
        slug: `pin-cat-${nonce()}`,
        title: "Pinned",
        template: "agent",
        visibility: "public",
      });

      authenticateAccessToken.mockResolvedValue({
        user: owner,
        scopes: ["sites:read"],
        installation: { _id: pinned._id, appId: "app_test", siteId: pinned._id },
      });

      const res = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_catalog_pinned",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: { name: "list_templates", arguments: {} },
        });

      const payload = parseToolPayload(res);
      expect(payload.templates.length).toBe(UNIFIED_SITE_TEMPLATES.length);
      const text = JSON.stringify(payload);
      expect(text).not.toContain(pinned._id.toString());
      expect(text).not.toContain("Pinned");
    });
  });
});