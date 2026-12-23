const express = require("express");
const request = require("supertest");

jest.mock("../../marketplace/oauth.service", () => ({
  authenticateAccessToken: jest.fn(),
}));

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { validateSiteReadiness } = require("../siteTools.service");
const { authenticateAccessToken } = require("../../marketplace/oauth.service");
const { resetPublicApiRateLimits } = require("../rateLimit");

const app = express();
app.use(express.json());
mountMcp(app);

const SECRET_BODY = "super-secret-bio-text-do-not-leak";
const SECRET_EMAIL = "leak-me@evil.test";

const snapshot = {
  readiness: process.env.FEATURE_MCP_READINESS_TOOL_ENABLED,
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
    username: `mcp_ready_${label}_${id}`,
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
  delete process.env.FEATURE_MCP_READINESS_TOOL_ENABLED;
  delete process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED;
  delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
  delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
  delete process.env.MCP_SITE_TOOLS_ENABLED;
}

function readySections(extra = {}) {
  return [
    {
      type: "hero",
      order: 0,
      visible: true,
      data: {
        practiceName: "Public Name",
        bio: SECRET_BODY,
        email: SECRET_EMAIL,
        ...extra,
      },
    },
  ];
}

describe("MCP validate_site_readiness", () => {
  afterEach(() => {
    resetPublicApiRateLimits();
    authenticateAccessToken.mockReset();
    if (snapshot.readiness === undefined) delete process.env.FEATURE_MCP_READINESS_TOOL_ENABLED;
    else process.env.FEATURE_MCP_READINESS_TOOL_ENABLED = snapshot.readiness;
    if (snapshot.catalog === undefined) delete process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_CATALOG_TOOLS_ENABLED = snapshot.catalog;
    if (snapshot.accountLimits === undefined) delete process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED;
    else process.env.FEATURE_MCP_ACCOUNT_LIMITS_ENABLED = snapshot.accountLimits;
    if (snapshot.onboarding === undefined) delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = snapshot.onboarding;
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
  });

  describe("FEATURE_MCP_READINESS_TOOL_ENABLED=false", () => {
    beforeEach(() => resetFeatureFlags());

    it("does not register validate_site_readiness when flag is off", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Off" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).not.toContain("validate_site_readiness");

      const res = await callTool(key.secret, "validate_site_readiness", {
        siteId: "507f1f77bcf86cd799439011",
      });
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body).toLowerCase()).toMatch(/unknown|not found|invalid/i);
    });

    it("keeps tools/list stable when readiness flag is off", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Parity" });
      const first = parseToolsList(await toolsList(key.secret));
      const second = parseToolsList(await toolsList(key.secret));
      expect(first).toEqual(second);
    });
  });

  describe("FEATURE_MCP_READINESS_TOOL_ENABLED=true", () => {
    beforeEach(() => {
      resetFeatureFlags();
      process.env.FEATURE_MCP_READINESS_TOOL_ENABLED = "true";
    });

    it("reports ready for a valid site without leaking section content", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `ready-${nonce()}`,
        title: "Ready Site",
        template: "healthcare",
        visibility: "public",
        sections: readySections(),
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Ready" });

      const payload = parseToolPayload(
        await callTool(key.secret, "validate_site_readiness", { siteId: site._id.toString() })
      );
      expect(payload.ready).toBe(true);
      expect(payload.siteId).toBe(site._id.toString());
      const checkIds = payload.checks.map((c) => c.id);
      expect(checkIds).toEqual(
        expect.arrayContaining([
          "slug_valid",
          "has_visible_sections",
          "has_hero_or_summary",
          "draft_approval",
          "visibility",
          "domains_pending",
          "has_version",
        ])
      );
      const text = JSON.stringify(payload);
      expect(text).not.toContain(SECRET_BODY);
      expect(text).not.toContain(SECRET_EMAIL);
      expect(text).not.toContain("Public Name");
      for (const check of payload.checks) {
        expect(typeof check.hint).toBe("string");
        expect(check.hint).not.toContain(SECRET_BODY);
      }
    });

    it("fails error checks for invalid slug and hidden sections", async () => {
      const user = await createUser();
      const badSlug = await Portfolio.create({
        owner: user._id,
        slug: "",
        title: "Bad Slug",
        template: "agent",
        visibility: "private",
        sections: readySections(),
      });
      const hidden = await Portfolio.create({
        owner: user._id,
        slug: `hidden-${nonce()}`,
        title: "Hidden",
        template: "agent",
        visibility: "private",
        sections: [{ type: "hero", order: 0, visible: false, data: { bio: SECRET_BODY } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Bad" });

      const slugPayload = parseToolPayload(
        await callTool(key.secret, "validate_site_readiness", {
          siteId: badSlug._id.toString(),
        })
      );
      expect(slugPayload.ready).toBe(false);
      expect(slugPayload.checks.find((c) => c.id === "slug_valid").ok).toBe(false);

      const hiddenPayload = parseToolPayload(
        await callTool(key.secret, "validate_site_readiness", {
          siteId: hidden._id.toString(),
        })
      );
      expect(hiddenPayload.ready).toBe(false);
      expect(hiddenPayload.checks.find((c) => c.id === "has_visible_sections").ok).toBe(false);
    });

    it("returns not_found for unowned sites", async () => {
      const owner = await createUser("owner");
      const other = await createUser("other");
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `foreign-${nonce()}`,
        title: "Foreign",
        template: "agent",
        visibility: "private",
        sections: readySections(),
      });
      const key = await createKey({ userId: other._id, scopes: ["sites:read"], name: "Other" });
      const res = await callTool(key.secret, "validate_site_readiness", {
        siteId: site._id.toString(),
      });
      expect(JSON.stringify(res.body)).toContain("not_found");
    });

    it("requires sites:read scope", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `scope-${nonce()}`,
        title: "Scope",
        template: "agent",
        visibility: "private",
        sections: readySections(),
      });
      const key = await createKey({ userId: user._id, scopes: ["webhooks:write"], name: "NoRead" });
      expect(JSON.stringify(await callTool(key.secret, "validate_site_readiness", {
        siteId: site._id.toString(),
      }))).toContain("insufficient_scope");
    });

    it("honors onlySiteId for site-scoped tokens", async () => {
      const owner = await createUser("scoped");
      const pinned = await Portfolio.create({
        owner: owner._id,
        slug: `pin-${nonce()}`,
        title: "Pinned",
        template: "agent",
        visibility: "public",
        sections: readySections(),
      });
      const other = await Portfolio.create({
        owner: owner._id,
        slug: `other-${nonce()}`,
        title: "Other",
        template: "agent",
        visibility: "public",
        sections: readySections(),
      });

      authenticateAccessToken.mockResolvedValue({
        user: owner,
        scopes: ["sites:read"],
        installation: { _id: pinned._id, appId: "app_test", siteId: pinned._id },
      });

      const okRes = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_readiness_pinned",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "validate_site_readiness",
            arguments: { siteId: pinned._id.toString() },
          },
        });
      expect(parseToolPayload(okRes).ready).toBe(true);

      const denied = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_readiness_pinned",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "validate_site_readiness",
            arguments: { siteId: other._id.toString() },
          },
        });
      expect(JSON.stringify(denied.body)).toContain("not_found");
    });

    it("validateSiteReadiness service matches MCP for onlySiteId guard", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `svc-${nonce()}`,
        title: "Svc",
        template: "agent",
        visibility: "public",
        sections: readySections(),
      });
      await expect(
        validateSiteReadiness({
          userId: user._id,
          siteId: site._id,
          onlySiteId: "507f1f77bcf86cd799439099",
        })
      ).rejects.toMatchObject({ code: "not_found" });
    });
  });
});