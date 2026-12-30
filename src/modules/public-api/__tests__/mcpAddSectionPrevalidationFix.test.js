const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const PortfolioVersion = require("../../portfolios/models/PortfolioVersion");
const portfolioService = require("../../portfolios/portfolio.service");
const portfolioDraftService = require("../../portfolios/portfolioDraft.service");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { resetPublicApiRateLimits } = require("../rateLimit");
const { assertSectionIdsInSectionsUpdate } = require("../../portfolios/portfolioSettingsValidation");

const app = express();
app.use(express.json());
mountMcp(app);

const FIX_FLAG = "FEATURE_MCP_ADD_SECTION_PREVALIDATION_FIX_ENABLED";
const PRE_FLAG = "FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED";
const CATALOG_FLAG = "FEATURE_MCP_SECTION_CATALOG_WRITES_ENABLED";
const PROFILE_FLAG = "FEATURE_MCP_PROFILE_SECTION_EDIT_ENABLED";
const PRE_EDIT = "FEATURE_MCP_PRE_EDIT_VERSION_ENABLED";

const snapshot = {
  [FIX_FLAG]: process.env[FIX_FLAG],
  [PRE_FLAG]: process.env[PRE_FLAG],
  [CATALOG_FLAG]: process.env[CATALOG_FLAG],
  [PROFILE_FLAG]: process.env[PROFILE_FLAG],
  [PRE_EDIT]: process.env[PRE_EDIT],
  drafts: process.env.SITE_DRAFTS_ENABLED,
  siteTools: process.env.MCP_SITE_TOOLS_ENABLED,
};

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser() {
  const id = nonce();
  return User.create({
    username: `mcp_aspf_${id}`,
    email: `aspf.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

function mcpHeaders(secret) {
  return { Authorization: `Bearer ${secret}`, Accept: "application/json, text/event-stream" };
}

async function callTool(secret, name, args, id = 2) {
  return request(app)
    .post("/api/mcp")
    .set(mcpHeaders(secret))
    .send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
}

function toolCallPayload(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  const text = String(root?.result?.content?.[0]?.text ?? root?.error?.message ?? "");
  return JSON.parse(text);
}

function isToolError(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  return Boolean(root?.result?.isError);
}

async function agentSiteWithHero(ownerId) {
  return Portfolio.create({
    owner: ownerId,
    slug: `aspf-${nonce()}`,
    title: "ASP",
    template: "agent",
    sections: [{ type: "hero", order: 0, visible: true, data: { title: "Hero" } }],
  });
}

describe("MCP add-section prevalidation fix", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env[PRE_FLAG] = "true";
    process.env[CATALOG_FLAG] = "true";
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(snapshot)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  describe("assertSectionIdsInSectionsUpdate allowedNewSectionId", () => {
    const baseline = [{ _id: new mongoose.Types.ObjectId(), type: "hero", order: 0 }];

    it("allows exactly one server-generated id when whitelisted", () => {
      const allowed = new mongoose.Types.ObjectId();
      const sections = [
        { _id: baseline[0]._id, type: "hero", order: 0 },
        { _id: allowed, type: "contact", order: 1 },
      ];
      expect(() =>
        assertSectionIdsInSectionsUpdate(sections, baseline, { allowedNewSectionId: allowed })
      ).not.toThrow();
    });

    it("rejects a second unknown section id", () => {
      const allowed = new mongoose.Types.ObjectId();
      const extra = new mongoose.Types.ObjectId();
      const sections = [
        { _id: baseline[0]._id, type: "hero", order: 0 },
        { _id: allowed, type: "contact", order: 1 },
        { _id: extra, type: "summary", order: 2 },
      ];
      expect(() =>
        assertSectionIdsInSectionsUpdate(sections, baseline, { allowedNewSectionId: allowed })
      ).toThrow(expect.objectContaining({ code: "INVALID_SECTION_ID" }));
    });

    it("rejects duplicate whitelisted ids", () => {
      const allowed = new mongoose.Types.ObjectId();
      const sections = [
        { _id: baseline[0]._id, type: "hero", order: 0 },
        { _id: allowed, type: "contact", order: 1 },
        { _id: allowed, type: "summary", order: 2 },
      ];
      expect(() =>
        assertSectionIdsInSectionsUpdate(sections, baseline, { allowedNewSectionId: allowed })
      ).toThrow(expect.objectContaining({ code: "INVALID_SECTION_ID" }));
    });
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("fix flag off (%s)", (_label, value) => {
    beforeEach(() => {
      if (value === undefined) delete process.env[FIX_FLAG];
      else process.env[FIX_FLAG] = value;
    });

    it("fails add_site_section when portfolio prevalidation is on", async () => {
      const user = await createUser();
      const site = await agentSiteWithHero(user._id);
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "FixOff" });

      const res = await callTool(key.secret, "add_site_section", {
        siteId: site._id.toString(),
        type: "contact",
      });
      expect(isToolError(res)).toBe(true);
      const payload = toolCallPayload(res);
      expect(payload.code).toBe("INVALID_SECTION_ID");
    });
  });

  describe("fix flag on", () => {
    beforeEach(() => {
      process.env[FIX_FLAG] = "true";
    });

    it("adds a catalog section under portfolio prevalidation", async () => {
      const user = await createUser();
      const site = await agentSiteWithHero(user._id);
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "FixOn" });

      const res = await callTool(key.secret, "add_site_section", {
        siteId: site._id.toString(),
        type: "contact",
      });
      expect(isToolError(res)).toBe(false);
      const payload = toolCallPayload(res);
      expect(payload.sections).toHaveLength(2);
      expect(payload.section.type).toBe("contact");

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.sections).toHaveLength(2);
    });

    it("rejects section limit before creating a draft or version", async () => {
      process.env[PRE_EDIT] = "true";
      const user = await createUser();
      const site = await agentSiteWithHero(user._id);
      for (let i = 0; i < 23; i += 1) {
        site.sections.push({
          type: "summary",
          order: i + 1,
          visible: true,
          data: { name: `S${i}` },
        });
      }
      await site.save();
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Limit" });

      const draftsBefore = await PortfolioDraft.countDocuments({ portfolioId: site._id });
      const versionsBefore = await PortfolioVersion.countDocuments({ portfolioId: site._id });

      const res = await callTool(key.secret, "add_site_section", {
        siteId: site._id.toString(),
        type: "contact",
      });
      expect(isToolError(res)).toBe(true);
      const payload = toolCallPayload(res);
      expect(payload.code).toBe("validation_error");
      expect(payload.message).toMatch(/Section limit exceeded/i);
      expect(payload.details?.field).toBe("type");

      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(draftsBefore);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(versionsBefore);
    });

    it("adds a profile section under portfolio prevalidation", async () => {
      process.env[PROFILE_FLAG] = "true";
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `prof-${nonce()}`,
        title: "Profile",
        template: "agent",
        sections: [
          { type: "hero", order: 0, visible: true, data: {} },
          { type: "summary", order: 1, visible: true, data: { name: "N", title: "T" } },
        ],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProfAdd" });

      const res = await callTool(key.secret, "add_site_profile_section", {
        siteId: site._id.toString(),
        type: "caseStudy",
        fields: { title: "Case" },
      });
      expect(isToolError(res)).toBe(false);
      const payload = toolCallPayload(res);
      expect(payload.section.type).toBe("caseStudy");
    });

    it("passes allowedNewSectionId only from server options, not client updates", async () => {
      const user = await createUser();
      const site = await agentSiteWithHero(user._id);
      const bogus = new mongoose.Types.ObjectId();
      const published = await Portfolio.findById(site._id).lean();
      const hero = published.sections[0];
      const working = [
        {
          _id: hero._id,
          type: hero.type,
          order: 0,
          visible: true,
          data: hero.data || {},
        },
        {
          _id: bogus,
          type: "contact",
          order: 1,
          visible: true,
          data: {},
        },
      ];
      const normalized = portfolioService.normalizeSections(working, {
        template: "agent",
        allowEmpty: true,
      });

      await expect(
        portfolioDraftService.validatePortfolioMutationInMemory(site._id, { sections: normalized })
      ).rejects.toMatchObject({ code: "INVALID_SECTION_ID" });

      const serverId = new mongoose.Types.ObjectId();
      const allowedWorking = [
        working[0],
        { ...working[1], _id: serverId },
      ];
      const allowedNormalized = portfolioService.normalizeSections(allowedWorking, {
        template: "agent",
        allowEmpty: true,
      });
      await expect(
        portfolioDraftService.validatePortfolioMutationInMemory(
          site._id,
          { sections: allowedNormalized },
          { allowedNewSectionId: serverId }
        )
      ).resolves.toBeTruthy();
    });
  });
});