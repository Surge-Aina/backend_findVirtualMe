const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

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

const EVIL = "javascript:alert('synthetic')";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser() {
  const id = nonce();
  return User.create({
    username: `mcp_core_${id}`,
    email: `core.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
    name: "Core Editor",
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
  if (Array.isArray(root)) {
    const first = root.find((entry) => entry?.result != null);
    return String(first?.result?.content?.[0]?.text ?? "");
  }
  return String(root?.result?.content?.[0]?.text ?? "");
}

async function callMcpBatch(secret, messages) {
  return request(app).post("/api/mcp").set(mcpHeaders(secret)).send(messages);
}

function batchEntryText(res, id) {
  const root = res.body;
  if (!Array.isArray(root)) return toolCallText(res);
  const entry = root.find((item) => item.id === id);
  return String(entry?.result?.content?.[0]?.text ?? "");
}

describe("MCP core section edit", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_MCP_CORE_SECTION_EDIT_ENABLED = "true";
  });

  afterEach(() => {
    delete process.env.FEATURE_MCP_CORE_SECTION_EDIT_ENABLED;
  });

  it("updates one projects section without changing the other", async () => {
    const user = await createUser();
    const p1 = new mongoose.Types.ObjectId();
    const p2 = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `dual-${nonce()}`,
      title: "Dual",
      template: "projectManager",
      sections: [
        { _id: p1, type: "projects", order: 0, data: { items: [{ title: "Keep", name: "Keep" }] } },
        { _id: p2, type: "projects", order: 1, data: { items: [{ title: "Change", name: "Change" }] } },
      ],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "CoreEdit" });
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: p2.toString(),
      fields: { items: [{ title: "Updated", name: "Updated", link: "https://example.test/p" }] },
    });
    const payload = JSON.parse(toolCallText(res));
    expect(payload.section.data.items[0].name).toBe("Updated");
    const draft = await PortfolioDraft.findOne({ portfolioId: site._id });
    const first = draft.sections.id(p1);
    expect(first.data.items[0].name).toBe("Keep");
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(1);
  });

  it("rejects unsafe URLs without draft writes", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `badurl-${nonce()}`,
      title: "Bad",
      template: "agent",
      sections: [{ _id: sid, type: "summary", order: 0, data: { name: "A" } }],
    });
    await PortfolioDraft.create({
      portfolioId: site._id,
      sections: site.sections,
      approvalState: "approved",
      source: "owner",
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BadUrl" });
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields: { resumeUrl: EVIL },
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(text).not.toContain(EVIL);
    const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
    expect(draft.approvalState).toBe("approved");
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects top-level __proto__ in raw JSON without draft or version writes (no draft)", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `proto-json-${nonce()}`,
      title: "ProtoJson",
      template: "agent",
      sections: [{ _id: sid, type: "summary", order: 0, data: { name: "A" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProtoJsonNoDraft" });
    const fields = JSON.parse('{"name":"B","__proto__":{"polluted":true}}');
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields,
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(text).not.toContain("polluted");
    expect(text).not.toContain("__proto__");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects nested __proto__ in raw JSON without mutating an approved draft", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `proto-nested-${nonce()}`,
      title: "ProtoNested",
      template: "projectManager",
      sections: [
        {
          _id: sid,
          type: "projects",
          order: 0,
          data: { items: [{ title: "A", name: "A", link: "https://example.test/a" }] },
        },
      ],
    });
    await PortfolioDraft.create({
      portfolioId: site._id,
      sections: site.sections,
      approvalState: "approved",
      source: "owner",
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProtoJsonApproved" });
    const fields = JSON.parse(
      '{"items":[{"title":"ok","name":"ok","link":"https://example.test/o","meta":{"__proto__":{"x":1}}}]}'
    );
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields,
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(text).not.toContain("__proto__");
    const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
    expect(draft.approvalState).toBe("approved");
    expect(draft.sections[0].data.items[0].name).toBe("A");
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects JSON-RPC batch with __proto__ in fields without draft or version writes", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `batch-proto-${nonce()}`,
      title: "BatchProto",
      template: "agent",
      sections: [{ _id: sid, type: "summary", order: 0, data: { name: "A" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BatchProto" });
    const fields = JSON.parse('{"name":"B","__proto__":{"polluted":true}}');
    const res = await callMcpBatch(key.secret, [
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "update_site_section",
          arguments: {
            siteId: site._id.toString(),
            sectionId: sid.toString(),
            fields,
          },
        },
      },
    ]);
    expect(Array.isArray(res.body)).toBe(true);
    const text = batchEntryText(res, 2);
    expect(text).toContain("validation_error");
    expect(text).not.toContain("polluted");
    expect(text).not.toContain("__proto__");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects JSON-RPC batch with __proto__ without mutating an approved draft", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `batch-draft-${nonce()}`,
      title: "BatchDraft",
      template: "agent",
      sections: [{ _id: sid, type: "summary", order: 0, data: { name: "A" } }],
    });
    await PortfolioDraft.create({
      portfolioId: site._id,
      sections: site.sections,
      approvalState: "approved",
      source: "owner",
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BatchDraft" });
    const fields = JSON.parse('{"name":"B","__proto__":{"polluted":true}}');
    const res = await callMcpBatch(key.secret, [
      { jsonrpc: "2.0", id: "a", method: "initialize", params: {} },
      {
        jsonrpc: "2.0",
        id: "b",
        method: "tools/call",
        params: {
          name: "update_site_section",
          arguments: {
            siteId: site._id.toString(),
            sectionId: sid.toString(),
            fields,
          },
        },
      },
    ]);
    expect(batchEntryText(res, "b")).toContain("validation_error");
    const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
    expect(draft.approvalState).toBe("approved");
    expect(draft.sections[0].data.name).toBe("A");
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects null resumeUrl without draft or version writes", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `nullurl-${nonce()}`,
      title: "NullUrl",
      template: "agent",
      sections: [{ _id: sid, type: "summary", order: 0, data: { name: "A" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "NullUrl" });
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields: { resumeUrl: null },
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects forbidden top-level field keys without draft or version writes (no draft)", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `proto-${nonce()}`,
      title: "Proto",
      template: "agent",
      sections: [{ _id: sid, type: "summary", order: 0, data: { name: "A" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProtoNoDraft" });
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields: { constructor: { polluted: true }, name: "B" },
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(text).not.toContain("polluted");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects nested forbidden field keys without mutating an approved draft", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `proto-draft-${nonce()}`,
      title: "ProtoDraft",
      template: "projectManager",
      sections: [
        {
          _id: sid,
          type: "projects",
          order: 0,
          data: { items: [{ title: "A", name: "A", link: "https://example.test/a" }] },
        },
      ],
    });
    await PortfolioDraft.create({
      portfolioId: site._id,
      sections: site.sections,
      approvalState: "approved",
      source: "owner",
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProtoApproved" });
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields: {
        items: [{ title: "ok", name: "ok", link: "https://example.test/o", prototype: { x: 1 } }],
      },
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(text).not.toContain("constructor");
    const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
    expect(draft.approvalState).toBe("approved");
    expect(draft.sections[0].data.items[0].name).toBe("A");
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects hero section type", async () => {
    const user = await createUser();
    const hid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `hero-${nonce()}`,
      title: "Hero",
      template: "agent",
      sections: [{ _id: hid, type: "hero", order: 0, data: { title: "H" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "HeroReject" });
    const res = await callTool(key.secret, "update_site_section", {
      siteId: site._id.toString(),
      sectionId: hid.toString(),
      fields: { title: "Nope" },
    });
    expect(toolCallText(res)).toContain("validation_error");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
  });
});