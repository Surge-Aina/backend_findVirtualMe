const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

jest.mock("../../marketplace/oauth.service", () => ({
  authenticateAccessToken: jest.fn(),
}));

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { authenticateAccessToken } = require("../../marketplace/oauth.service");
const { resetPublicApiRateLimits } = require("../rateLimit");

const app = express();
app.use(express.json());
mountMcp(app);

const snapshot = {
  sectionDetail: process.env.FEATURE_MCP_SECTION_DETAIL_ENABLED,
  onboarding: process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED,
  drafts: process.env.SITE_DRAFTS_ENABLED,
};

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser(label = "owner") {
  const id = nonce();
  return User.create({
    username: `mcp_sec_${label}_${id}`,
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
    annotations: JSON.stringify(tool.annotations || {}),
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

describe("MCP get_site_section", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
  });

  afterEach(() => {
    if (snapshot.sectionDetail === undefined) delete process.env.FEATURE_MCP_SECTION_DETAIL_ENABLED;
    else process.env.FEATURE_MCP_SECTION_DETAIL_ENABLED = snapshot.sectionDetail;
    if (snapshot.onboarding === undefined) delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = snapshot.onboarding;
    if (snapshot.drafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = snapshot.drafts;
    authenticateAccessToken.mockReset();
  });

  describe("FEATURE_MCP_SECTION_DETAIL_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_MCP_SECTION_DETAIL_ENABLED;
      process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = "true";
    });

    it("keeps tools/list byte-identical with onboarding enabled", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DetailOff" });
      const first = await toolsList(key.secret);
      const second = await toolsList(key.secret);
      expect(parseToolsList(first)).toEqual(parseToolsList(second));
      expect(parseToolsList(first).map((t) => t.name)).not.toContain("get_site_section");
    });

    it("rejects direct get_site_section calls", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `detail-off-${nonce()}`,
        title: "Off",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { headline: "Hi" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DetailOffCall" });
      const sectionId = site.sections[0]._id.toString();
      const res = await callTool(key.secret, "get_site_section", {
        siteId: site._id.toString(),
        sectionId,
      });
      expect(res.status).toBe(200);
      expect(toolCallText(res).toLowerCase()).toMatch(/unknown|not found|invalid/i);
    });
  });

  describe("FEATURE_MCP_SECTION_DETAIL_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_MCP_SECTION_DETAIL_ENABLED = "true";
      process.env.FEATURE_COMPONENT_FAQ_ENABLED = "true";
    });

    it("registers get_site_section when onboarding tools flag is off", async () => {
      delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DetailOnly" });
      const listed = await toolsList(key.secret);
      const names = parseToolsList(listed).map((t) => t.name);
      expect(names).toContain("get_site_section");
      expect(names).not.toContain("list_site_sections");
    });

    it("returns core section data from draft and component section views", async () => {
      process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = "true";
      const user = await createUser();
      const heroId = new mongoose.Types.ObjectId();
      const faqId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `detail-on-${nonce()}`,
        title: "Detail",
        template: "agent",
        visibility: "private",
        sections: [
          {
            _id: heroId,
            type: "hero",
            order: 0,
            visible: true,
            data: { practiceName: "Published Hero", _internal: "hide-me" },
          },
        ],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: [
          {
            _id: heroId,
            type: "hero",
            order: 0,
            visible: true,
            data: { practiceName: "Draft Hero", tagline: "Synthetic", _secret: "x" },
          },
          {
            _id: faqId,
            type: "faq",
            order: 1,
            visible: true,
            data: {
              sectionTitle: "FAQ",
              items: [{ question: "Q1", answer: "A1" }],
            },
          },
        ],
        approvalState: "pending_owner",
        source: "owner",
      });

      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DetailOn" });
      const listed = await toolsList(key.secret);
      const detailTool = parseToolsList(listed).find((t) => t.name === "get_site_section");
      expect(detailTool).toBeDefined();
      expect(detailTool.annotations).toContain("readOnlyHint");

      const heroRes = await callTool(key.secret, "get_site_section", {
        siteId: site._id.toString(),
        sectionId: heroId.toString(),
      });
      const heroPayload = parseToolPayload(heroRes);
      expect(heroPayload.dataSource).toBe("draft");
      expect(heroPayload.section).toMatchObject({
        sectionId: heroId.toString(),
        type: "hero",
        kind: "core",
      });
      expect(heroPayload.section.data.practiceName).toBe("Draft Hero");
      expect(JSON.stringify(heroPayload)).not.toContain("_secret");
      expect(JSON.stringify(heroPayload)).not.toContain("_internal");
      expect(heroPayload.section.data).not.toHaveProperty("owner");

      const faqRes = await callTool(key.secret, "get_site_section", {
        siteId: site._id.toString(),
        sectionId: faqId.toString(),
      });
      const faqPayload = parseToolPayload(faqRes);
      expect(faqPayload.section.blockType).toBe("faq");
      expect(faqPayload.section.props).toEqual(
        expect.objectContaining({
          sectionTitle: "FAQ",
        })
      );
    });

    it("strips nested PII from core section data", async () => {
      const user = await createUser();
      const projectSectionId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `pii-${nonce()}`,
        title: "PII",
        template: "dataScientist",
        sections: [
          {
            _id: projectSectionId,
            type: "projects",
            order: 0,
            data: {
              ownerId: "oid-leak",
              ownerEmail: "secret.owner@leak.example",
              accessToken: "tok-leak",
              items: [
                {
                  title: "Synthetic project",
                  owner: "nested-owner",
                  token: "nested-token",
                  _internal: "hide",
                  __v: 3,
                },
              ],
            },
          },
        ],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DetailPii" });
      const res = await callTool(key.secret, "get_site_section", {
        siteId: site._id.toString(),
        sectionId: projectSectionId.toString(),
      });
      const payload = parseToolPayload(res);
      const blob = JSON.stringify(payload);
      expect(blob).not.toContain("oid-leak");
      expect(blob).not.toContain("secret.owner@leak");
      expect(blob).not.toContain("tok-leak");
      expect(blob).not.toContain("nested-owner");
      expect(blob).not.toContain("nested-token");
      expect(payload.section.data.items[0].title).toBe("Synthetic project");
    });

    it("returns contact sections through publicSectionView like list_site_sections", async () => {
      const user = await createUser();
      const contactId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `contact-${nonce()}`,
        title: "Contact",
        template: "agent",
        sections: [
          {
            _id: contactId,
            type: "contact",
            order: 0,
            data: {
              email: "desk@example.test",
              headline: "Reach us",
              ownerEmail: "secret@leak.example",
            },
          },
        ],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DetailContact" });
      const res = await callTool(key.secret, "get_site_section", {
        siteId: site._id.toString(),
        sectionId: contactId.toString(),
      });
      const payload = parseToolPayload(res);
      expect(payload.section.type).toBe("ContactLeadForm");
      expect(payload.section.blockType).toBe("contact");
      expect(payload.section.props).toEqual(
        expect.objectContaining({ headline: "Reach us" })
      );
      expect(JSON.stringify(payload)).not.toContain("secret@leak");
    });

    it("uses empty draft sections when a draft exists (not_found for published-only section)", async () => {
      const user = await createUser();
      const publishedOnlyId = new mongoose.Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `empty-draft-${nonce()}`,
        title: "DraftEmpty",
        template: "agent",
        sections: [
          {
            _id: publishedOnlyId,
            type: "hero",
            order: 0,
            data: { title: "Published only" },
          },
        ],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: [],
        approvalState: "pending_owner",
        source: "owner",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "EmptyDraft" });
      const res = await callTool(key.secret, "get_site_section", {
        siteId: site._id.toString(),
        sectionId: publishedOnlyId.toString(),
      });
      expect(toolCallText(res)).toContain("not_found");
    });

    it("returns not_found for foreign sites, pinned mismatch, and unknown section ids", async () => {
      const user = await createUser();
      const stranger = await createUser("stranger");
      const owned = await Portfolio.create({
        owner: user._id,
        slug: `owned-${nonce()}`,
        title: "Owned",
        template: "agent",
        sections: [{ type: "summary", order: 0, data: { name: "S" } }],
      });
      const foreign = await Portfolio.create({
        owner: stranger._id,
        slug: `foreign-${nonce()}`,
        title: "Foreign",
        template: "agent",
        sections: [{ type: "summary", order: 0, data: { name: "F" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DetailAuth" });

      const foreignRes = await callTool(key.secret, "get_site_section", {
        siteId: foreign._id.toString(),
        sectionId: foreign.sections[0]._id.toString(),
      });
      expect(toolCallText(foreignRes)).toContain("not_found");

      const missingSection = await callTool(key.secret, "get_site_section", {
        siteId: owned._id.toString(),
        sectionId: new mongoose.Types.ObjectId().toString(),
      });
      expect(toolCallText(missingSection)).toContain("not_found");

      authenticateAccessToken.mockResolvedValue({
        user,
        scopes: ["sites:read"],
        installation: { _id: owned._id, appId: "app_test", siteId: owned._id },
      });
      const pinnedOther = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_pinned_detail",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "get_site_section",
            arguments: {
              siteId: foreign._id.toString(),
              sectionId: foreign.sections[0]._id.toString(),
            },
          },
        });
      expect(toolCallText(pinnedOther)).toContain("not_found");
    });
  });
});