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

const BAD_COLOR = "#3366ff; background:url(evil)";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser() {
  const id = nonce();
  return User.create({
    username: `mcp_theme_${id}`,
    email: `theme.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
    name: "Theme Editor",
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

async function callMcpBatch(secret, messages) {
  return request(app).post("/api/mcp").set(mcpHeaders(secret)).send(messages);
}

function batchEntryText(res, id) {
  const root = res.body;
  if (!Array.isArray(root)) return toolCallText(res);
  const entry = root.find((item) => item.id === id);
  return String(entry?.result?.content?.[0]?.text ?? "");
}

describe("MCP theme patch", () => {
  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_MCP_THEME_PATCH_ENABLED = "true";
  });

  afterEach(() => {
    delete process.env.FEATURE_MCP_THEME_PATCH_ENABLED;
  });

  it("merges accent without dropping other custom colors", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `theme-${nonce()}`,
      title: "Theme",
      template: "agent",
      themeId: "aurora",
      themeTokens: { page: "#111111", text: "#eeeeee" },
      sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ThemePatch" });
    const res = await callTool(key.secret, "update_site_theme", {
      siteId: site._id.toString(),
      colors: { accent: "#ff5500" },
    });
    const payload = JSON.parse(toolCallText(res));
    expect(payload.themeTokens.page).toBe("#111111");
    expect(payload.themeTokens.text).toBe("#eeeeee");
    expect(payload.themeTokens.accent).toBe("#ff5500");
    const published = await Portfolio.findById(site._id).lean();
    expect(published.themeTokens?.accent).toBeUndefined();
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(1);
  });

  it("rejects colors containing __proto__ in raw JSON without draft or version writes", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `proto-theme-${nonce()}`,
      title: "ProtoTheme",
      template: "agent",
      sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProtoTheme" });
    const colors = JSON.parse('{"accent":"#3366ff","__proto__":{"polluted":true}}');
    const res = await callTool(key.secret, "update_site_theme", {
      siteId: site._id.toString(),
      colors,
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(text).not.toContain("polluted");
    expect(text).not.toContain("__proto__");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects nested __proto__ in colors without mutating an approved draft", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `proto-draft-theme-${nonce()}`,
      title: "ProtoDraftTheme",
      template: "agent",
      themeTokens: { accent: "#111111" },
      sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
    });
    await PortfolioDraft.create({
      portfolioId: site._id,
      sections: site.sections,
      themeTokens: { accent: "#111111" },
      approvalState: "approved",
      source: "owner",
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProtoThemeApproved" });
    const colors = JSON.parse('{"accent":"#3366ff","nested":{"__proto__":{"x":1}}}');
    const res = await callTool(key.secret, "update_site_theme", {
      siteId: site._id.toString(),
      colors,
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
    expect(draft.approvalState).toBe("approved");
    expect(draft.themeTokens.accent).toBe("#111111");
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects JSON-RPC batch with __proto__ in colors without draft or version writes", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `batch-theme-${nonce()}`,
      title: "BatchTheme",
      template: "agent",
      sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BatchTheme" });
    const colors = JSON.parse('{"accent":"#3366ff","__proto__":{"polluted":true}}');
    const res = await callMcpBatch(key.secret, [
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "update_site_theme",
          arguments: { siteId: site._id.toString(), colors },
        },
      },
    ]);
    expect(batchEntryText(res, 2)).toContain("validation_error");
    expect(JSON.stringify(res.body)).not.toContain("polluted");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
    expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
  });

  it("rejects invalid colors before draft write", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `bad-${nonce()}`,
      title: "Bad",
      template: "agent",
      sections: [{ type: "hero", order: 0, data: { title: "Hi" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "BadColor" });
    const res = await callTool(key.secret, "update_site_theme", {
      siteId: site._id.toString(),
      colors: { accent: BAD_COLOR },
    });
    const text = toolCallText(res);
    expect(text).toContain("validation_error");
    expect(text).not.toContain(BAD_COLOR);
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
  });

  it("rejects non-agent template", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `pm-${nonce()}`,
      title: "PM",
      template: "projectManager",
      sections: [{ type: "summary", order: 0, data: { name: "A" } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "NotAgent" });
    const res = await callTool(key.secret, "update_site_theme", {
      siteId: site._id.toString(),
      themeId: "slate",
    });
    expect(toolCallText(res)).toContain("agent template");
    expect(await PortfolioDraft.findOne({ portfolioId: site._id })).toBeNull();
  });
});