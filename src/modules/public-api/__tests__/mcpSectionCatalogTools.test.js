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
const portfolioService = require("../../portfolios/portfolio.service");

const app = express();
app.use(express.json());
mountMcp(app);

const snapshot = {
  catalog: process.env.FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED,
  components: process.env.FEATURE_COMPONENTS_ENABLED,
  drafts: process.env.SITE_DRAFTS_ENABLED,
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

describe("MCP section catalog tools", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    delete process.env.FEATURE_COMPONENTS_ENABLED;
  });

  afterEach(() => {
    if (snapshot.catalog === undefined) delete process.env.FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED;
    else process.env.FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED = snapshot.catalog;
    if (snapshot.components === undefined) delete process.env.FEATURE_COMPONENTS_ENABLED;
    else process.env.FEATURE_COMPONENTS_ENABLED = snapshot.components;
    if (snapshot.drafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = snapshot.drafts;
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
  });

  describe("FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED;
    });

    it("keeps tools/list stable and hides catalog tools", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CatOff" });
      const first = await toolsList(key.secret);
      const second = await toolsList(key.secret);
      expect(parseToolsList(first)).toEqual(parseToolsList(second));
      const names = parseToolsList(first).map((t) => t.name);
      expect(names).not.toContain("add_site_section");
      expect(names).not.toContain("remove_site_section");
    });
  });

  describe("FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED = "true";
    });

    it("registers catalog tools without onboarding flag", async () => {
      delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CatOn" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).toContain("add_site_section");
      expect(names).toContain("remove_site_section");
    });

    it("adds a projects section preserving existing ids", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `pm-${nonce()}`,
        title: "PM Site",
        template: "projectManager",
        sections: [{ _id: heroId, type: "hero", order: 0, visible: true, data: { title: "H" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "AddProj" });
      const res = await callTool(key.secret, "add_site_section", {
        siteId: site._id.toString(),
        type: "projects",
      });
      const payload = parseToolPayload(res);
      const ids = payload.sections.map((s) => s.sectionId);
      expect(ids).toContain(heroId.toString());
      expect(ids.length).toBe(2);
      expect(payload.sections.find((s) => s.type === "projects")).toBeTruthy();
      expect(payload.section.type).toBe("projects");
    });

    it("inserts at position and produces contiguous order", async () => {
      const user = await createUser();
      const a = new mongoose.Types.ObjectId();
      const b = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `order-${nonce()}`,
        title: "Order",
        template: "agent",
        sections: [
          { _id: a, type: "hero", order: 0, data: {} },
          { _id: b, type: "summary", order: 1, data: { name: "A" } },
        ],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Pos" });
      const res = await callTool(key.secret, "add_site_section", {
        siteId: site._id.toString(),
        type: "contact",
        position: 1,
      });
      const payload = parseToolPayload(res);
      expect(payload.sections.map((s) => s.order)).toEqual([0, 1, 2]);
      expect(payload.sections[1].type).toBe("contact");
    });

    it("rejects invalid add without creating draft or versions", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `reject-${nonce()}`,
        title: "Reject",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: {} }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "RejectAdd" });
      const res = await callTool(key.secret, "add_site_section", {
        siteId: site._id.toString(),
        type: "bookingRequest",
      });
      expect(toolCallText(res)).toContain("validation_error");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects invalid add with approved draft unchanged", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `reject-draft-${nonce()}`,
        title: "RejectDraft",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: {} }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "RejectApproved" });
      const res = await callTool(key.secret, "add_site_section", {
        siteId: site._id.toString(),
        type: "not_a_real_block",
      });
      expect(toolCallText(res)).toContain("validation_error");
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.approvalState).toBe("approved");
      expect(draft.source).toBe("owner");
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("removes a section and returns previousVersionNumber for revert", async () => {
      const user = await createUser();
      const keepId = new mongoose.Types.ObjectId();
      const removeId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `remove-${nonce()}`,
        title: "Remove",
        template: "agent",
        sections: [
          { _id: keepId, type: "hero", order: 0, data: { title: "Stay" } },
          { _id: removeId, type: "summary", order: 1, data: { name: "Go" } },
        ],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Remove" });
      const removeRes = await callTool(key.secret, "remove_site_section", {
        siteId: site._id.toString(),
        sectionId: removeId.toString(),
        confirm: true,
      });
      const removed = parseToolPayload(removeRes);
      expect(removed.sections.length).toBe(1);
      expect(removed.previousVersionNumber).toBeGreaterThanOrEqual(1);

      const revertRes = await callTool(key.secret, "revert_version", {
        siteId: site._id.toString(),
        versionNumber: removed.previousVersionNumber,
      });
      expect(toolCallText(revertRes)).not.toMatch(/error|not_found/i);
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id });
      const types = draft.sections.map((s) => s.type);
      expect(types).toContain("summary");
    });

    it("rejects removal without confirm before any write", async () => {
      const user = await createUser();
      const a = new mongoose.Types.ObjectId();
      const b = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `noconfirm-${nonce()}`,
        title: "NoConfirm",
        template: "agent",
        sections: [
          { _id: a, type: "hero", order: 0, data: {} },
          { _id: b, type: "summary", order: 1, data: { name: "S" } },
        ],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "NoConfirm" });
      const res = await callTool(key.secret, "remove_site_section", {
        siteId: site._id.toString(),
        sectionId: b.toString(),
        confirm: false,
      });
      expect(toolCallText(res)).toContain("validation_error");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    });
  });
});