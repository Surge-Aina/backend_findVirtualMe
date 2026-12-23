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
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const PortfolioVersion = require("../../portfolios/models/PortfolioVersion");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { authenticateAccessToken } = require("../../marketplace/oauth.service");
const { resetPublicApiRateLimits } = require("../rateLimit");

const app = express();
app.use(express.json());
mountMcp(app);

const FORBIDDEN_SNIPPETS = [
  "paymentIntentId",
  "owner@example.test",
  '"email"',
  '"phone"',
  '"owner"',
  "sections",
  "content",
];

const snapshot = {
  onboarding: process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED,
  siteTools: process.env.MCP_SITE_TOOLS_ENABLED,
  domainTools: process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED,
  versionDiff: process.env.FEATURE_VERSION_DIFF_ENABLED,
  drafts: process.env.SITE_DRAFTS_ENABLED,
};

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser(label = "owner") {
  const id = nonce();
  return User.create({
    username: `mcp_onb_${label}_${id}`,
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

async function callTool(secret, name, arguments_) {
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
  delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
  delete process.env.MCP_SITE_TOOLS_ENABLED;
  delete process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED;
  delete process.env.FEATURE_VERSION_DIFF_ENABLED;
  delete process.env.SITE_DRAFTS_ENABLED;
}

describe("MCP onboarding tools", () => {
  afterEach(() => {
    resetPublicApiRateLimits();
    if (snapshot.onboarding === undefined) delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = snapshot.onboarding;
    if (snapshot.siteTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = snapshot.siteTools;
    if (snapshot.domainTools === undefined) delete process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED = snapshot.domainTools;
    if (snapshot.versionDiff === undefined) delete process.env.FEATURE_VERSION_DIFF_ENABLED;
    else process.env.FEATURE_VERSION_DIFF_ENABLED = snapshot.versionDiff;
    if (snapshot.drafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = snapshot.drafts;
    authenticateAccessToken.mockReset();
  });

  describe("FEATURE_MCP_ONBOARDING_TOOLS_ENABLED=false", () => {
    beforeEach(() => {
      resetFeatureFlags();
    });

    it.each([
      ["unset", undefined],
      ["false", "false"],
      ["TRUE", "TRUE"],
    ])("keeps tools/list parity when flag is %s", async (_label, value) => {
      if (value === undefined) delete process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED;
      else process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = value;
      process.env.MCP_SITE_TOOLS_ENABLED = "true";

      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "OnbOff" });
      const listed = await toolsList(key.secret);
      expect(listed.status).toBe(200);
      const tools = parseToolsList(listed);
      const names = tools.map((t) => t.name).sort();
      expect(names).not.toContain("get_site_status");
      expect(names).not.toContain("list_site_sections");

      const listSites = tools.find((t) => t.name === "list_sites");
      expect(listSites.schema).not.toContain("cursor");

      const listVersions = tools.find((t) => t.name === "list_versions");
      expect(listVersions).toBeDefined();
      expect(listVersions.schema).not.toContain("limit");

      const baseline = await toolsList(key.secret);
      expect(parseToolsList(listed)).toEqual(parseToolsList(baseline));
    });

    it("does not register list_site_sections and rejects direct calls", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `sec-off-${nonce()}`,
        title: "Sections Off",
        template: "agent",
        visibility: "private",
        sections: [{ type: "hero", order: 0, data: { headline: "secret" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "SectionsOff" });
      const listed = await toolsList(key.secret);
      expect(parseToolsList(listed).map((t) => t.name)).not.toContain("list_site_sections");

      const res = await callTool(key.secret, "list_site_sections", { siteId: site._id.toString() });
      expect(res.status).toBe(200);
      const text = toolCallText(res);
      expect(text.toLowerCase()).toMatch(/unknown|not found|invalid/i);
    });

    it("does not register get_site_status and rejects direct calls", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `off-${nonce()}`,
        title: "Off Site",
        template: "agent",
        visibility: "private",
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "StatusOff" });
      const listed = await toolsList(key.secret);
      expect(parseToolsList(listed).map((t) => t.name)).not.toContain("get_site_status");

      const res = await callTool(key.secret, "get_site_status", { siteId: site._id.toString() });
      expect(res.status).toBe(200);
      const text = toolCallText(res);
      expect(text.toLowerCase()).toMatch(/unknown|not found|invalid/i);
    });
  });

  describe("FEATURE_MCP_ONBOARDING_TOOLS_ENABLED=true", () => {
    beforeEach(() => {
      resetFeatureFlags();
      process.env.FEATURE_MCP_ONBOARDING_TOOLS_ENABLED = "true";
      process.env.MCP_SITE_TOOLS_ENABLED = "true";
      process.env.SITE_DRAFTS_ENABLED = "true";
    });

    it("paginates list_sites with cursor and rejects invalid cursor", async () => {
      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "Pages" });
      const sites = [];
      for (let i = 0; i < 3; i += 1) {
        sites.push(
          await Portfolio.create({
            owner: user._id,
            slug: `p${i}-${nonce()}`,
            title: `Page Site ${i}`,
            template: "agent",
            visibility: "private",
          })
        );
      }
      sites.sort((a, b) => String(a._id).localeCompare(String(b._id)));

      const page1 = await callTool(key.secret, "list_sites", { limit: 2 });
      const page1Payload = parseToolPayload(page1);
      expect(page1Payload.nextCursor).toBeTruthy();
      expect(page1Payload.hasMore).toBe(true);
      const titles1 = page1Payload.sites.map((s) => s.title);
      expect(titles1).toEqual([sites[0].title, sites[1].title]);

      const page2 = await callTool(key.secret, "list_sites", {
        limit: 2,
        cursor: page1Payload.nextCursor,
      });
      const page2Payload = parseToolPayload(page2);
      expect(page2Payload.sites.map((s) => s.title)).toEqual([sites[2].title]);

      const bad = await callTool(key.secret, "list_sites", { cursor: "not-a-valid-cursor" });
      expect(toolCallText(bad)).toContain("invalid_cursor");
    });

    it("honors onlySiteId for list_sites cursor and get_site_status", async () => {
      const owner = await createUser("pinned");
      const pinned = await Portfolio.create({
        owner: owner._id,
        slug: `pin-${nonce()}`,
        title: "Pinned Only",
        template: "agent",
        visibility: "public",
      });
      const other = await Portfolio.create({
        owner: owner._id,
        slug: `oth-${nonce()}`,
        title: "Other Owned",
        template: "agent",
        visibility: "private",
      });

      authenticateAccessToken.mockResolvedValue({
        user: owner,
        scopes: ["sites:read"],
        installation: { _id: pinned._id, appId: "app_test", siteId: pinned._id },
      });

      const listWithCursor = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_pinned_onb",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "list_sites",
            arguments: { limit: 1, cursor: "AAAAAAAAAAAAAAAAAAAAAAAA" },
          },
        });
      expect(toolCallText(listWithCursor)).toContain("Pinned Only");
      expect(toolCallText(listWithCursor)).not.toContain("Other Owned");

      const crossStatus = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_pinned_onb",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "get_site_status", arguments: { siteId: other._id.toString() } },
        });
      expect(toolCallText(crossStatus)).toContain("not_found");
    });

    it("limits list_versions and exposes get_site_status without content or PII", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `stat-${nonce()}`,
        title: "Status Site",
        template: "agent",
        visibility: "public",
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: [{ type: "summary", order: 0, data: { bio: "should-not-export" } }],
        approvalState: "pending_owner",
        source: "api",
      });
      const snapshotBase = {
        title: "Status Site",
        slug: site.slug,
        visibility: "public",
        sections: [{ type: "summary", order: 0, data: { bio: "leak@example.test" } }],
      };
      await PortfolioVersion.create([
        {
          portfolioId: site._id,
          versionNumber: 1,
          publishedAt: new Date("2026-01-01T00:00:00.000Z"),
          publishedBy: user._id,
          source: "api",
          snapshot: snapshotBase,
        },
        {
          portfolioId: site._id,
          versionNumber: 2,
          publishedAt: new Date("2026-01-02T00:00:00.000Z"),
          publishedBy: user._id,
          source: "api",
          snapshot: { ...snapshotBase, title: "Status Site v2" },
        },
      ]);

      await User.findByIdAndUpdate(user._id, {
        $set: {
          domains: [
            {
              domain: "status.example.test",
              portfolioId: String(site._id),
              type: "byod",
              status: "pending",
              paymentIntentId: "pi_hidden",
              notes: "do-not-leak",
            },
          ],
        },
      });

      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "OnbOn" });
      const listed = await toolsList(key.secret);
      const tools = parseToolsList(listed);
      expect(tools.find((t) => t.name === "list_sites").schema).toContain("cursor");
      expect(tools.find((t) => t.name === "list_versions").schema).toContain("limit");
      expect(tools.map((t) => t.name)).toContain("get_site_status");

      const versions = await callTool(key.secret, "list_versions", { siteId: site._id.toString(), limit: 1 });
      const versionsText = toolCallText(versions);
      expect(versionsText).toContain("versionNumber");
      expect((versionsText.match(/versionNumber/g) || []).length).toBe(1);

      const status = await callTool(key.secret, "get_site_status", { siteId: site._id.toString() });
      const statusPayload = parseToolPayload(status);
      expect(statusPayload).toMatchObject({
        siteId: site._id.toString(),
        slug: site.slug,
        published: true,
        draftMode: true,
        approvalState: "pending_owner",
        latestVersionNumber: 2,
      });
      expect(statusPayload.domains.some((d) => d.domain === "status.example.test")).toBe(true);
      expect(Object.keys(statusPayload).sort()).toEqual(
        [
          "approvalState",
          "domains",
          "draftMode",
          "latestVersionNumber",
          "published",
          "siteId",
          "slug",
        ].sort()
      );
      for (const entry of statusPayload.domains) {
        expect(Object.keys(entry).sort()).toEqual(["domain", "status"]);
      }
      const payloadText = JSON.stringify(statusPayload);
      expect(payloadText).not.toContain("should-not-export");
      expect(payloadText).not.toContain("leak@example.test");
      for (const snippet of FORBIDDEN_SNIPPETS) {
        expect(payloadText).not.toContain(snippet);
      }

      const stranger = await createUser("stranger");
      const foreign = await Portfolio.create({
        owner: stranger._id,
        slug: `for-${nonce()}`,
        title: "Foreign",
        template: "agent",
        visibility: "public",
      });
      const denied = await callTool(key.secret, "get_site_status", { siteId: foreign._id.toString() });
      expect(toolCallText(denied)).toContain("not_found");
    });

    it("lists site sections in order from draft without body or PII", async () => {
      const user = await createUser();
      const { Types } = require("mongoose");
      const contactSectionId = new Types.ObjectId();
      const faqSectionId = new Types.ObjectId();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `secs-${nonce()}`,
        title: "Sections Site",
        template: "agent",
        visibility: "public",
        sections: [
          {
            type: "contact",
            order: 5,
            data: { email: "published@example.test", phone: "555-0100", sectionTitle: "Published contact" },
          },
        ],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: [
          {
            _id: contactSectionId,
            type: "contact",
            order: 1,
            visible: true,
            data: {
              sectionTitle: "Reach us",
              email: "owner@example.test",
              phone: "555-9999",
              address: "123 Secret St",
            },
          },
          {
            _id: faqSectionId,
            type: "faq",
            order: 0,
            visible: false,
            data: {
              sectionTitle: "Questions",
              items: [{ question: "Q", answer: "body with leak@example.test" }],
            },
          },
        ],
        approvalState: "pending_owner",
        source: "api",
      });

      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "SectionsOn" });
      const listed = await toolsList(key.secret);
      expect(parseToolsList(listed).map((t) => t.name)).toContain("list_site_sections");

      const res = await callTool(key.secret, "list_site_sections", { siteId: site._id.toString() });
      const payload = parseToolPayload(res);
      expect(payload.siteId).toBe(site._id.toString());
      expect(payload.sections).toHaveLength(2);
      expect(payload.sections.map((s) => s.order)).toEqual([0, 1]);
      expect(payload.sections[0]).toMatchObject({
        id: String(faqSectionId),
        type: "faq",
        order: 0,
        visible: false,
        componentId: null,
        title: "Questions",
      });
      expect(payload.sections[1]).toMatchObject({
        id: String(contactSectionId),
        type: "contact",
        order: 1,
        visible: true,
        title: "Reach us",
      });
      for (const row of payload.sections) {
        expect(Object.keys(row).sort()).toEqual(
          ["componentId", "id", "order", "title", "type", "visible"].sort()
        );
      }

      const payloadText = JSON.stringify(payload);
      expect(payloadText).not.toContain("owner@example.test");
      expect(payloadText).not.toContain("leak@example.test");
      expect(payloadText).not.toContain("published@example.test");
      expect(payloadText).not.toContain("555-");
      expect(payloadText).not.toContain("Secret St");
      expect(payloadText).not.toContain('"items"');
      expect(payloadText).not.toContain('"data"');
      expect(payloadText).not.toContain("should-not-export");

      const stranger = await createUser("stranger2");
      const foreign = await Portfolio.create({
        owner: stranger._id,
        slug: `sec-for-${nonce()}`,
        title: "Foreign Sections",
        template: "agent",
        visibility: "public",
      });
      const denied = await callTool(key.secret, "list_site_sections", { siteId: foreign._id.toString() });
      expect(toolCallText(denied)).toContain("not_found");

      authenticateAccessToken.mockResolvedValue({
        user,
        scopes: ["sites:read"],
        installation: { _id: site._id, appId: "app_test", siteId: site._id },
      });
      const cross = await request(app)
        .post("/api/mcp")
        .set({
          Authorization: "Bearer fvm_at_pinned_sections",
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "list_site_sections", arguments: { siteId: foreign._id.toString() } },
        });
      expect(toolCallText(cross)).toContain("not_found");
    });
  });
});