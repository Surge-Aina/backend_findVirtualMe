const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { resetPublicApiRateLimits } = require("../rateLimit");

const app = express();
app.use(express.json());
mountMcp(app);

const EVIL = "javascript:alert('synthetic')";
const FLAG = "FEATURE_MCP_BUSINESS_SECTION_EDIT_ENABLED";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser() {
  const id = nonce();
  return User.create({
    username: `mcp_biz_${id}`,
    email: `biz.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

function mcpHeaders(secret) {
  return { Authorization: `Bearer ${secret}`, Accept: "application/json, text/event-stream" };
}

async function callTool(secret, name, args) {
  return request(app)
    .post("/api/mcp")
    .set(mcpHeaders(secret))
    .send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
}

function toolCallText(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  return String(root?.result?.content?.[0]?.text ?? "");
}

describe("MCP business section edit", () => {
  const flagSnapshot = process.env[FLAG];

  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env[FLAG] = "true";
    delete process.env.FEATURE_MCP_CORE_SECTION_EDIT_ENABLED;
  });

  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
  });

  it("flag off: tools/list omits update_site_business_section", async () => {
    delete process.env[FLAG];
    const user = await createUser();
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Biz" });
    const listed = await request(app)
      .post("/api/mcp")
      .set(mcpHeaders(key.secret))
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(JSON.stringify(listed.body)).not.toContain("update_site_business_section");
  });

  it("edits services, hours, faq and seo and records a version", async () => {
    const user = await createUser();
    const sectionIds = {
      services: new mongoose.Types.ObjectId(),
      hours: new mongoose.Types.ObjectId(),
      faq: new mongoose.Types.ObjectId(),
      seo: new mongoose.Types.ObjectId(),
    };
    const site = await Portfolio.create({
      owner: user._id,
      slug: `biz-${nonce()}`,
      title: "Biz Site",
      template: "handyman",
      sections: [
        { _id: sectionIds.services, type: "services", order: 0, data: { items: [] } },
        { _id: sectionIds.hours, type: "hours", order: 1, data: {} },
        { _id: sectionIds.faq, type: "faq", order: 2, data: { items: [] } },
        { _id: sectionIds.seo, type: "seo", order: 3, data: {} },
      ],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BizEdit" });

    const cases = [
      [
        sectionIds.services,
        { sectionTitle: "Our Services", items: [{ title: "Tune-up", price: 49 }] },
      ],
      [sectionIds.hours, { weekdays: "9-5", saturday: "Closed" }],
      [sectionIds.faq, { items: [{ question: "Q?", answer: "A." }] }],
      [sectionIds.seo, { siteTitle: "Biz", metaDescription: "Synthetic desc" }],
    ];

    for (const [sectionId, fields] of cases) {
      const res = await callTool(key.secret, "update_site_business_section", {
        siteId: site._id.toString(),
        sectionId: sectionId.toString(),
        fields,
      });
      const payload = JSON.parse(toolCallText(res));
      expect(payload.versionNumber).toBeGreaterThan(0);
      expect(payload.draftMode).toBe(true);
    }
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeTruthy();
  });

  it("rejects unsafe URLs and forbidden keys before draft write", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `reject-${nonce()}`,
      title: "Reject",
      template: "handyman",
      sections: [{ _id: sid, type: "services", order: 0, data: { items: [] } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Reject" });

    const badUrl = await callTool(key.secret, "update_site_business_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields: { items: [{ title: "X", image: EVIL }] },
    });
    expect(JSON.parse(toolCallText(badUrl)).code).toBe("validation_error");
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();

    const proto = await request(app)
      .post("/api/mcp")
      .set(mcpHeaders(key.secret))
      .send({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name: "update_site_business_section",
          arguments: {
            siteId: site._id.toString(),
            sectionId: sid.toString(),
            fields: JSON.parse('{"__proto__":{"polluted":true},"sectionTitle":"Bad"}'),
          },
        },
      });
    const protoText = toolCallText(proto);
    expect(protoText).toContain("validation_error");
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();
  });
});