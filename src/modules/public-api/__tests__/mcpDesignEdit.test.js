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

const EVIL_URL = "javascript:alert('synthetic-leak')";

const snapshot = {
  design: process.env.FEATURE_MCP_DESIGN_EDIT_ENABLED,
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

function parseToolPayload(res) {
  return JSON.parse(toolCallText(res));
}

describe("MCP design edit tools", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
  });

  afterEach(() => {
    if (snapshot.design === undefined) delete process.env.FEATURE_MCP_DESIGN_EDIT_ENABLED;
    else process.env.FEATURE_MCP_DESIGN_EDIT_ENABLED = snapshot.design;
    if (snapshot.layout === undefined) delete process.env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_LAYOUT_TOOLS_ENABLED = snapshot.layout;
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
    if (snapshot.drafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = snapshot.drafts;
  });

  describe("FEATURE_MCP_DESIGN_EDIT_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_MCP_DESIGN_EDIT_ENABLED;
    });

    it("does not add design tools to tools/list", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "DesignOff" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).not.toContain("update_hero_section");
      expect(names).not.toContain("update_social_links");
      expect(names).toContain("update_site_content");
    });
  });

  describe("FEATURE_MCP_DESIGN_EDIT_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_MCP_DESIGN_EDIT_ENABLED = "true";
    });

    it("registers design tools independently of onboarding", async () => {
      delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "DesignOn" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).toContain("update_hero_section");
      expect(names).toContain("update_social_links");
    });

    it("updates hero text and root-relative CTA URL", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `hero-${nonce()}`,
        title: "Hero",
        template: "agent",
        sections: [
          {
            _id: heroId,
            type: "hero",
            order: 0,
            data: { practiceName: "Before", primaryButtonUrl: "https://old.example.test" },
          },
        ],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "HeroEdit" });
      const res = await callTool(key.secret, "update_hero_section", {
        siteId: site._id.toString(),
        sectionId: heroId.toString(),
        fields: { tagline: "Synthetic tagline", primaryButtonUrl: "/" },
      });
      const payload = parseToolPayload(res);
      expect(payload.section.data.tagline).toBe("Synthetic tagline");
      expect(payload.section.data.primaryButtonUrl).toBe("/");
      expect(payload.versionNumber).toBeGreaterThanOrEqual(1);
    });

    it("rejects unsafe hero URLs without echoing input or touching draft", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `hero-bad-${nonce()}`,
        title: "HeroBad",
        template: "agent",
        sections: [{ _id: heroId, type: "hero", order: 0, data: { practiceName: "X" } }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "HeroBad" });
      const res = await callTool(key.secret, "update_hero_section", {
        siteId: site._id.toString(),
        sectionId: heroId.toString(),
        fields: { ctaUrl: EVIL_URL },
      });
      const text = toolCallText(res);
      expect(text).toContain("validation_error");
      expect(text).not.toContain(EVIL_URL);
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.approvalState).toBe("approved");
      expect(draft.source).toBe("owner");
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects unsafe hero URLs when no draft exists without creating a draft", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `hero-nodraft-${nonce()}`,
        title: "HeroNoDraft",
        template: "agent",
        sections: [{ _id: heroId, type: "hero", order: 0, data: { practiceName: "X" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "HeroNoDraft" });
      const res = await callTool(key.secret, "update_hero_section", {
        siteId: site._id.toString(),
        sectionId: heroId.toString(),
        fields: { ctaUrl: EVIL_URL },
      });
      expect(toolCallText(res)).toContain("validation_error");
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects non-hero section ids without touching an approved draft", async () => {
      const user = await createUser();
      const summaryId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `not-hero-${nonce()}`,
        title: "NotHero",
        template: "agent",
        sections: [{ _id: summaryId, type: "summary", order: 0, data: { name: "S" } }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "NotHero" });
      const res = await callTool(key.secret, "update_hero_section", {
        siteId: site._id.toString(),
        sectionId: summaryId.toString(),
        fields: { title: "Nope" },
      });
      expect(toolCallText(res)).toContain("validation_error");
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.approvalState).toBe("approved");
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects unknown hero fields without touching draft state", async () => {
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `hero-keys-${nonce()}`,
        title: "HeroKeys",
        template: "agent",
        sections: [{ _id: heroId, type: "hero", order: 0, data: { practiceName: "X" } }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "HeroKeys" });
      const res = await callTool(key.secret, "update_hero_section", {
        siteId: site._id.toString(),
        sectionId: heroId.toString(),
        fields: { ownerSecretField: "leak" },
      });
      expect(toolCallText(res)).toContain("validation_error");
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.approvalState).toBe("approved");
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects invalid social URLs without creating a draft", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `social-bad-${nonce()}`,
        title: "SocialBad",
        template: "agent",
        socialLinks: { github: "" },
        sections: [{ type: "hero", order: 0, data: {} }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "SocialBad" });
      const res = await callTool(key.secret, "update_social_links", {
        siteId: site._id.toString(),
        links: { github: EVIL_URL },
      });
      const text = toolCallText(res);
      expect(text).toContain("validation_error");
      expect(text).not.toContain(EVIL_URL);
      expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects invalid social URLs without touching an approved draft", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `social-draft-${nonce()}`,
        title: "SocialDraft",
        template: "agent",
        socialLinks: { github: "https://github.com/old" },
        sections: [{ type: "hero", order: 0, data: {} }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        socialLinks: site.socialLinks,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "SocialDraft" });
      const res = await callTool(key.secret, "update_social_links", {
        siteId: site._id.toString(),
        links: { github: EVIL_URL },
      });
      expect(toolCallText(res)).toContain("validation_error");
      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.approvalState).toBe("approved");
      expect(draft.socialLinks.github).toBe("https://github.com/old");
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("does not list design edit tools when SITE_DRAFTS_ENABLED is off", async () => {
      process.env.SITE_DRAFTS_ENABLED = "false";
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "DesignNoDrafts" });
      const names = parseToolsList(await toolsList(key.secret)).map((t) => t.name);
      expect(names).not.toContain("update_hero_section");
      expect(names).not.toContain("update_social_links");
    });

    it("updates social links with http and mailto email", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `social-${nonce()}`,
        title: "Social",
        template: "agent",
        socialLinks: { github: "", linkedin: "" },
        sections: [{ type: "hero", order: 0, data: {} }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        socialLinks: site.socialLinks,
        approvalState: "approved",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Social" });
      const res = await callTool(key.secret, "update_social_links", {
        siteId: site._id.toString(),
        links: {
          github: "https://github.com/synthetic-user",
          email: "mailto:desk@example.test",
        },
      });
      const payload = parseToolPayload(res);
      expect(payload.socialLinks.github).toBe("https://github.com/synthetic-user");
      expect(payload.socialLinks.email).toBe("mailto:desk@example.test");
      const versions = await PortfolioVersion.find({ portfolioId: site._id }).lean();
      expect(versions.length).toBe(1);
    });
  });
});