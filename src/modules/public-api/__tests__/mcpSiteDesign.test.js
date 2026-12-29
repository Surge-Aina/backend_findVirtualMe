const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

jest.mock("../../marketplace/oauth.service", () => ({
  authenticateAccessToken: jest.fn(),
}));

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const PortfolioVersion = require("../../portfolios/models/PortfolioVersion");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { resetPublicApiRateLimits } = require("../rateLimit");
const { platformHost } = require("../siteView");

const app = express();
app.use(express.json());
mountMcp(app);

const FLAG = "FEATURE_MCP_SITE_DESIGN_SETTINGS_ENABLED";
const BAD_COLOR = "#3366ff; background:url(evil)";

const snapshot = {
  [FLAG]: process.env[FLAG],
  siteTools: process.env.MCP_SITE_TOOLS_ENABLED,
  drafts: process.env.SITE_DRAFTS_ENABLED,
};

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser(label = "owner") {
  const id = nonce();
  return User.create({
    username: `mcp_design_${label}_${id}`,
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
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  const content = root?.result?.content?.[0]?.text ?? root?.error?.message ?? JSON.stringify(root);
  return String(content);
}

describe("MCP site design settings (W13-2)", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
  });

  afterEach(() => {
    if (snapshot[FLAG] === undefined) delete process.env[FLAG];
    else process.env[FLAG] = snapshot[FLAG];
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
    if (snapshot.drafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = snapshot.drafts;
  });

  describe(`${FLAG} unset`, () => {
    beforeEach(() => {
      delete process.env[FLAG];
    });

    it("keeps tools/list stable and omits site design tools", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read", "sites:write"], name: "Off" });
      const first = parseToolsList(await toolsList(key.secret));
      const second = parseToolsList(await toolsList(key.secret));
      expect(first).toEqual(second);
      const names = first.map((t) => t.name);
      expect(names).not.toContain("get_site_design");
      expect(names).not.toContain("update_site_design");
    });
  });

  describe(`${FLAG}=false`, () => {
    beforeEach(() => {
      process.env[FLAG] = "false";
    });

    it("omits site design tools from tools/list", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read", "sites:write"], name: "False" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).not.toContain("get_site_design");
      expect(names).not.toContain("update_site_design");
    });
  });

  describe(`${FLAG}=true`, () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("exposes get_site_design without MCP_SITE_TOOLS_ENABLED", async () => {
      delete process.env.MCP_SITE_TOOLS_ENABLED;
      const user = await createUser();
      const slug = `design-read-${nonce()}`;
      const site = await Portfolio.create({
        owner: user._id,
        slug,
        title: "Design Read",
        template: "agent",
        layoutMode: "stacked",
        navBrand: { mode: "icon", iconKey: "FaRocket", initialsText: "AB", initialsFill: "color" },
        sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "ReadDesign" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).toContain("get_site_design");
      expect(names).toContain("update_site_design");
      expect(names).not.toContain("publish_site");

      const res = await callTool(key.secret, "get_site_design", { siteId: site._id.toString() });
      const payload = JSON.parse(toolCallText(res));
      expect(payload.layoutMode).toBe("stacked");
      expect(payload.navBrand.iconKey).toBe("FaRocket");
      expect(payload.dataSource).toBe("published");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    });

    it("merges navBrand, sets initialsFill to color, and records a version", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `design-write-${nonce()}`,
        title: "Design Write",
        template: "agent",
        layoutMode: "stacked",
        navBrand: {
          mode: "initials",
          initialsText: "XY",
          initialsFill: "image",
          initialsBgColor: "#111111",
          initialsBgImageUrl: "https://evil.test/bg.png",
        },
        sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "WriteDesign" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).toContain("update_site_design");

      const res = await callTool(key.secret, "update_site_design", {
        siteId: site._id.toString(),
        navBrand: { initialsBgColor: "#22c55e" },
      });
      const payload = JSON.parse(toolCallText(res));
      expect(payload.navBrand.initialsText).toBe("XY");
      expect(payload.navBrand.initialsFill).toBe("color");
      expect(payload.navBrand.initialsBgColor).toBe("#22c55e");
      expect(payload.navBrand.initialsBgImageUrl).toBe("");
      expect(payload.versionNumber).toBeGreaterThan(0);
      const published = await Portfolio.findById(site._id).lean();
      expect(published.navBrand?.initialsBgColor).not.toBe("#22c55e");
    });

    it("rejects layoutMode changes on non-agent templates", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `pm-layout-${nonce()}`,
        title: "PM",
        template: "projectManager",
        sections: [{ type: "summary", order: 0, data: { name: "A" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "PmLayout" });
      const res = await callTool(key.secret, "update_site_design", {
        siteId: site._id.toString(),
        layoutMode: "singleSection",
      });
      expect(toolCallText(res)).toContain("agent template");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    });

    it("rejects forbidden navBrand keys in raw JSON without draft writes", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `proto-design-${nonce()}`,
        title: "Proto",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProtoDesign" });
      const navBrand = JSON.parse('{"mode":"icon","iconKey":"FaRocket","__proto__":{"polluted":true}}');
      const res = await callTool(key.secret, "update_site_design", {
        siteId: site._id.toString(),
        navBrand,
      });
      const text = toolCallText(res);
      expect(text).toContain("validation_error");
      expect(text).not.toContain("polluted");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects initialsBgImageUrl and invalid colors before draft write", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `forbid-${nonce()}`,
        title: "Forbid",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ForbidDesign" });

      const imageRes = await callTool(key.secret, "update_site_design", {
        siteId: site._id.toString(),
        navBrand: { initialsBgImageUrl: "https://cdn.example.test/bg.png" },
      });
      expect(toolCallText(imageRes)).toContain("not allowed");

      const colorRes = await callTool(key.secret, "update_site_design", {
        siteId: site._id.toString(),
        navBrand: { initialsBgColor: BAD_COLOR },
      });
      const colorText = toolCallText(colorRes);
      expect(colorText).toContain("validation_error");
      expect(colorText).not.toContain(BAD_COLOR);
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    });

    it("publish_site response omits design fields when flag is off (main parity)", async () => {
      delete process.env[FLAG];
      process.env.MCP_SITE_TOOLS_ENABLED = "true";
      process.env.SITE_DRAFTS_ENABLED = "true";
      const user = await createUser();
      const slug = `parity-pub-${nonce()}`;
      const site = await Portfolio.create({
        owner: user._id,
        slug,
        title: "Parity Publish",
        template: "agent",
        visibility: "private",
        sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug,
        visibility: "public",
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ParityPub" });
      await callTool(key.secret, "submit_for_publish", { siteId: site._id.toString() });
      const res = await callTool(key.secret, "publish_site", { siteId: site._id.toString() });
      const payload = JSON.parse(toolCallText(res));
      expect(payload.slug).toBeUndefined();
      expect(payload.url).toBeUndefined();
      expect(payload.hostname).toBeUndefined();
      expect(payload.domains).toBeUndefined();
      expect(Object.keys(payload).sort()).toEqual(
        ["published", "siteId", "versionNumber", "visibility"].sort()
      );
      process.env[FLAG] = "true";
    });

    it("adds slug, url, hostname, and domains to publish_site when public", async () => {
      const user = await createUser();
      const slug = `pub-${nonce()}`;
      const site = await Portfolio.create({
        owner: user._id,
        slug,
        title: "Publish URL",
        template: "agent",
        visibility: "private",
        sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug,
        visibility: "public",
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "PublishDesign" });
      await callTool(key.secret, "submit_for_publish", { siteId: site._id.toString() });
      const res = await callTool(key.secret, "publish_site", { siteId: site._id.toString() });
      const payload = JSON.parse(toolCallText(res));
      expect(payload.published).toBe(true);
      expect(payload.slug).toBe(slug);
      expect(payload.hostname).toBe(`${slug}.${platformHost()}`);
      expect(payload.url).toBe(`https://${slug}.${platformHost()}`);
      expect(Array.isArray(payload.domains)).toBe(true);
    });

    it("no-draft publish includes slug and public url when flag is on", async () => {
      process.env.SITE_DRAFTS_ENABLED = "false";
      const user = await createUser();
      const slug = `nodraft-${nonce()}`;
      const site = await Portfolio.create({
        owner: user._id,
        slug,
        title: "No Draft Pub",
        template: "agent",
        visibility: "private",
        sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "NoDraftPub" });
      const res = await callTool(key.secret, "publish_site", { siteId: site._id.toString() });
      const payload = JSON.parse(toolCallText(res));
      expect(payload.slug).toBe(slug);
      expect(payload.visibility).toBe("public");
      expect(payload.url).toBe(`https://${slug}.${platformHost()}`);
      expect(payload.hostname).toBe(`${slug}.${platformHost()}`);
      process.env.SITE_DRAFTS_ENABLED = "true";
    });

    it("does not list update_site_design when SITE_DRAFTS_ENABLED is off", async () => {
      process.env.SITE_DRAFTS_ENABLED = "false";
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read", "sites:write"], name: "NoDrafts" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).toContain("get_site_design");
      expect(names).not.toContain("update_site_design");
    });
  });
});