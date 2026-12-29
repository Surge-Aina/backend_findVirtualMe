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

const app = express();
app.use(express.json());
mountMcp(app);

const snapshot = {
  layout: process.env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED,
  siteTools: process.env.MCP_SITE_TOOLS_ENABLED,
  drafts: process.env.SITE_DRAFTS_ENABLED,
};

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser(label = "owner") {
  const id = nonce();
  return User.create({
    username: `mcp_layout_${label}_${id}`,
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

function parseToolPayload(res) {
  return JSON.parse(toolCallText(res));
}

describe("MCP layout tools", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
  });

  afterEach(() => {
    if (snapshot.layout === undefined) delete process.env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED = snapshot.layout;
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
    if (snapshot.drafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = snapshot.drafts;
  });

  describe("FEATURE_MCP_LAYOUT_TOOLS_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED;
    });

    it("keeps tools/list stable when layout flag is off", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "LayoutOff" });
      const first = await toolsList(key.secret);
      const second = await toolsList(key.secret);
      expect(parseToolsList(first)).toEqual(parseToolsList(second));
      const names = parseToolsList(first).map((t) => t.name);
      expect(names).not.toContain("reorder_site_sections");
      expect(names).not.toContain("set_section_visibility");
    });
  });

  describe("FEATURE_MCP_LAYOUT_TOOLS_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED = "true";
    });

    it("registers layout tools without onboarding flag", async () => {
      delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "LayoutOn" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).toContain("reorder_site_sections");
      expect(names).toContain("set_section_visibility");
    });

    it("reorders draft sections and records one version", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const summaryId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `layout-${nonce()}`,
        title: "Layout",
        template: "agent",
        sections: [
          { _id: heroId, type: "hero", order: 0, visible: true, data: { title: "H" } },
          { _id: summaryId, type: "summary", order: 1, visible: true, data: { name: "S" } },
        ],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });

      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Reorder" });
      const res = await callTool(key.secret, "reorder_site_sections", {
        siteId: site._id.toString(),
        sectionIds: [summaryId.toString(), heroId.toString()],
      });
      const payload = parseToolPayload(res);
      expect(payload.sections.map((s) => s.sectionId)).toEqual([
        summaryId.toString(),
        heroId.toString(),
      ]);
      expect(payload.versionNumber).toBeGreaterThanOrEqual(1);
      const versions = await PortfolioVersion.find({ portfolioId: site._id }).lean();
      expect(versions.length).toBe(1);
    });

    it("rejects invalid reorder without changing an approved draft or versions", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `layout-bad-${nonce()}`,
        title: "Bad",
        template: "agent",
        sections: [{ _id: heroId, type: "hero", order: 0, data: {} }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BadReorder" });
      const secretId = new mongoose.Types.ObjectId().toString();
      const res = await callTool(key.secret, "reorder_site_sections", {
        siteId: site._id.toString(),
        sectionIds: [secretId],
      });
      const text = toolCallText(res);
      expect(text).toContain("validation_error");
      expect(text).not.toContain(secretId);
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.sections[0]._id.toString()).toBe(heroId.toString());
      expect(draft.approvalState).toBe("approved");
      expect(draft.source).toBe("owner");
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects invalid reorder when no draft exists without creating a draft", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `layout-noderaft-${nonce()}`,
        title: "NoDraft",
        template: "agent",
        sections: [{ _id: heroId, type: "hero", order: 0, data: {} }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BadReorderNoDraft" });
      const bogusId = new mongoose.Types.ObjectId().toString();
      const res = await callTool(key.secret, "reorder_site_sections", {
        siteId: site._id.toString(),
        sectionIds: [bogusId],
      });
      expect(toolCallText(res)).toContain("validation_error");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects unknown section visibility without touching an approved draft", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `vis-bad-${nonce()}`,
        title: "VisBad",
        template: "agent",
        sections: [{ _id: heroId, type: "hero", order: 0, visible: true, data: {} }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "VisBad" });
      const unknownId = new mongoose.Types.ObjectId().toString();
      const res = await callTool(key.secret, "set_section_visibility", {
        siteId: site._id.toString(),
        sectionId: unknownId,
        visible: false,
      });
      expect(toolCallText(res)).toContain("not_found");
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.approvalState).toBe("approved");
      expect(draft.source).toBe("owner");
      expect(draft.sections[0].visible).toBe(true);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects unknown section visibility when no draft exists without creating a draft", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `vis-noderaft-${nonce()}`,
        title: "VisNoDraft",
        template: "agent",
        sections: [{ _id: heroId, type: "hero", order: 0, visible: true, data: {} }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "VisNoDraft" });
      const unknownId = new mongoose.Types.ObjectId().toString();
      const res = await callTool(key.secret, "set_section_visibility", {
        siteId: site._id.toString(),
        sectionId: unknownId,
        visible: false,
      });
      expect(toolCallText(res)).toContain("not_found");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("does not list layout tools when SITE_DRAFTS_ENABLED is off", async () => {
      process.env.SITE_DRAFTS_ENABLED = "false";
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "LayoutNoDrafts" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).not.toContain("reorder_site_sections");
      expect(names).not.toContain("set_section_visibility");
    });

    it("sets section visibility on draft", async () => {
      const user = await createUser();
      const sectionId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `vis-${nonce()}`,
        title: "Vis",
        template: "agent",
        sections: [{ _id: sectionId, type: "hero", order: 0, visible: true, data: {} }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Vis" });
      const res = await callTool(key.secret, "set_section_visibility", {
        siteId: site._id.toString(),
        sectionId: sectionId.toString(),
        visible: false,
      });
      const payload = parseToolPayload(res);
      expect(payload.section.visible).toBe(false);
      expect(payload.versionNumber).toBeGreaterThanOrEqual(1);
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.approvalState).toBe("pending_owner");
    });
  });
});