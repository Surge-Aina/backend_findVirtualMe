const express = require("express");
const request = require("supertest");

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { resetPublicApiRateLimits } = require("../rateLimit");
const { validateMcpToolCallRawInput } = require("../mcpRawToolInput");
const { prevalidateSiteContentUpdate } = require("../contentPrevalidation");

const app = express();
app.use(express.json());
mountMcp(app);

const FLAG = "FEATURE_MCP_CONTENT_PREVALIDATION_ENABLED";
const flagSnapshot = process.env[FLAG];

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser() {
  const id = nonce();
  return User.create({
    username: `mcp_cpv_${id}`,
    email: `cpv.${id}@example.test`,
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

function toolCallText(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  return String(root?.result?.content?.[0]?.text ?? "");
}

function toolCallPayload(res) {
  return JSON.parse(toolCallText(res));
}

describe("MCP content prevalidation", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
  });

  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
  });

  describe("flag off parity", () => {
    it.each([
      ["unset", undefined],
      ["false", "false"],
      ["TRUE", "TRUE"],
    ])("applies content updates the same when flag is %s", async (_label, value) => {
      if (value === undefined) delete process.env[FLAG];
      else process.env[FLAG] = value;

      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `cpv-off-${nonce()}`,
        title: "Parity",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { description: "Before" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CpvOff" });

      const res = await callTool(key.secret, "update_site_content", {
        siteId: site._id.toString(),
        content: { about: "After parity" },
      });
      expect(res.status).toBe(200);
      const payload = toolCallPayload(res);
      expect(payload.content.about).toBe("After parity");
      expect(payload.draftMode).toBe(true);

      const polluted = JSON.parse('{"about":"x","__proto__":{"polluted":true}}');
      expect(
        validateMcpToolCallRawInput({
          jsonrpc: "2.0",
          id: 9,
          method: "tools/call",
          params: {
            name: "update_site_content",
            arguments: { siteId: site._id.toString(), content: polluted },
          },
        })
      ).toBeNull();

      const pollutedCall = await callTool(
        key.secret,
        "update_site_content",
        { siteId: site._id.toString(), content: polluted },
        10
      );
      expect(pollutedCall.status).toBe(200);
    });

    it.each([
      ["draft mode", "true"],
      ["non-draft mode", "false"],
    ])("accepts non-string about in %s (matches main)", async (_label, draftsEnabled) => {
      delete process.env[FLAG];
      process.env.SITE_DRAFTS_ENABLED = draftsEnabled;

      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `cpv-about-off-${nonce()}`,
        title: "About parity",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { description: "Before" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CpvAboutOff" });

      const res = await callTool(key.secret, "update_site_content", {
        siteId: site._id.toString(),
        content: { about: { not: "a string" } },
      });
      expect(res.status).toBe(200);
      const payload = toolCallPayload(res);
      expect(payload.code).toBeUndefined();
      expect(payload.content.about).toBe("Before");
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("rejects forbidden keys in raw update_site_content content", () => {
      const content = JSON.parse('{"about":"ok","__proto__":{"polluted":true}}');
      const result = validateMcpToolCallRawInput({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "update_site_content",
          arguments: { siteId: "507f1f77bcf86cd799439011", content },
        },
      });
      expect(result).not.toBeNull();
      expect(result.errors[0].payload.code).toBe("validation_error");
      expect(JSON.stringify(result.errors[0].payload)).not.toContain("polluted");
    });

    it("prevalidates merges on cloned sections without mutating the stored draft", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `cpv-on-${nonce()}`,
        title: "Prevalidate",
        template: "projectManager",
        sections: [
          {
            type: "summary",
            order: 0,
            data: { name: "Alex", title: "PM", email: "alex@example.test" },
          },
          { type: "contact", order: 1, data: { email: "alex@example.test" } },
        ],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: site.sections,
        approvalState: "approved",
        source: "api",
        title: site.title,
        slug: site.slug,
      });

      const draftDoc = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const before = draftDoc.sections[0].data.name;

      expect(() =>
        prevalidateSiteContentUpdate({
          template: "projectManager",
          sections: draftDoc.sections,
          content: {
            contact: JSON.parse('{"email":"a@example.test","__proto__":{"x":1}}'),
          },
        })
      ).toThrow(/Disallowed key/i);

      expect(() =>
        prevalidateSiteContentUpdate({
          template: "projectManager",
          sections: draftDoc.sections,
          content: { summary: { name: "Alexa" } },
        })
      ).not.toThrow();

      const draftAfter = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draftAfter.sections[0].data.name).toBe(before);
    });

    it("records successful MCP content writes after prevalidation", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `cpv-write-${nonce()}`,
        title: "Write",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { description: "Start" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CpvOn" });

      const res = await callTool(key.secret, "update_site_content", {
        siteId: site._id.toString(),
        content: { about: "Validated write" },
      });
      expect(res.status).toBe(200);
      const payload = toolCallPayload(res);
      expect(payload.content.about).toBe("Validated write");
      expect(payload.versionNumber).toBeGreaterThan(0);
    });

    it("rejects non-string about before persisting draft changes", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `cpv-about-on-${nonce()}`,
        title: "About type",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { description: "Keep" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CpvAboutOn" });

      const res = await callTool(key.secret, "update_site_content", {
        siteId: site._id.toString(),
        content: { about: 12345 },
      });
      expect(res.status).toBe(200);
      const payload = toolCallPayload(res);
      expect(payload.code).toBe("validation_error");
      expect(payload.message).toMatch(/about must be a string/i);

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft).toBeNull();
    });

    it.each([
      ["draft disabled", "false"],
      ["draft enabled", "true"],
    ])("does not persist any field when a later key fails (%s)", async (_label, draftsEnabled) => {
      process.env.SITE_DRAFTS_ENABLED = draftsEnabled;

      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `cpv-atomic-${nonce()}`,
        title: "Atomic",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { description: "Published baseline" } }],
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        sections: [{ type: "hero", order: 0, data: { description: "Stale draft only" } }],
        approvalState: "approved",
        source: "api",
        title: site.title,
        slug: site.slug,
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CpvAtomic" });

      const res = await callTool(key.secret, "update_site_content", {
        siteId: site._id.toString(),
        content: {
          about: "Would apply first without atomic validation",
          experience: { items: [{ title: "Should fail on agent template" }] },
        },
      });
      expect(res.status).toBe(200);
      const payload = toolCallPayload(res);
      expect(payload.code).toBe("validation_error");
      expect(payload.message).toMatch(/experience is not supported|experience section is missing/i);

      const published = await Portfolio.findById(site._id).lean();
      expect(published.sections[0].data.description).toBe("Published baseline");

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      if (draftsEnabled === "true") {
        expect(draft).not.toBeNull();
        const hero = draft.sections.find((s) => s.type === "hero");
        expect(hero.data.description).toBe("Stale draft only");
      } else {
        expect(draft.sections[0].data.description).toBe("Stale draft only");
      }
    });

    it("rejects invalid template keys before persisting draft changes", async () => {
      const user = await createUser();
      const site = await Portfolio.create({
        owner: user._id,
        slug: `cpv-bad-${nonce()}`,
        title: "Bad field",
        template: "agent",
        sections: [{ type: "hero", order: 0, data: { description: "Keep" } }],
      });
      const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CpvBad" });

      const res = await callTool(key.secret, "update_site_content", {
        siteId: site._id.toString(),
        content: { experience: { items: [{ title: "Should fail" }] } },
      });
      expect(res.status).toBe(200);
      const payload = toolCallPayload(res);
      expect(payload.code).toBe("validation_error");
      expect(payload.message).toMatch(/experience is not supported|experience section is missing/i);

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft).toBeNull();
    });
  });
});
