/**
 * End-to-end new customer flow (in-process app + MongoMemoryServer + supertest).
 * Flags: ACCOUNT_TEAMS_ENABLED, MCP_SITE_TOOLS_ENABLED, SITE_DRAFTS_ENABLED.
 */
jest.mock("../modules/payments/subscription-access.service", () => ({
  getActiveSubscriptionForUser: jest.fn().mockResolvedValue(null),
}));
jest.mock("../modules/marketplace/oauth.service", () => ({
  authenticateAccessToken: jest.fn(),
}));
jest.mock("../shared/services/s3Service", () => ({
  deleteManyByPrefix: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("openai", () =>
  jest.fn().mockImplementation(() => ({
    chat: { completions: { create: jest.fn() } },
  }))
);
jest.mock("../modules/domains/cloudflare.service", () => ({
  name: "cloudflare",
  addDomain: jest.fn().mockResolvedValue({
    verified: false,
    dnsRecords: [
      { type: "CNAME", host: "www.integration.example.com", value: "customers.findvirtual.me" },
    ],
    apexGuidance: { redirectWwwTo: "www.integration.example.com" },
  }),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn().mockResolvedValue(undefined),
}));

const express = require("express");
const request = require("supertest");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Account = require("../modules/account-teams/models/Account");
const AccountMembership = require("../modules/account-teams/models/AccountMembership");
const Portfolio = require("../modules/portfolios/models/Portfolio");
const User = require("../shared/models/User");
const authHttpRoutes = require("../modules/auth/auth.http.routes");
const developerKeys = require("../modules/public-api/developerKeys.routes");
const domainRoutes = require("../modules/domains/domains.routes");
const domainRouterRoutes = require("../modules/domains/DomainRouter/DomainRouter.routes");
const { mountPublicApi } = require("../modules/public-api/mount");
const { mountMcp } = require("../modules/public-api/mcp");
const { resetPublicApiRateLimits } = require("../modules/public-api/rateLimit");
const { templateToPortfolioType } = require("../shared/utils/templateToPortfolioType");
const {
  INDEX_NAME,
  ensureAccountsCreatedFromOwnerIndex,
  isSatisfiedIndex,
} = require("../modules/account-teams/ensureAccountsCreatedFromOwnerIndex");

const app = express();
app.use(express.json());
app.use("/api/auth", authHttpRoutes);
app.use("/api/developer/api-keys", developerKeys);
mountPublicApi(app);
mountMcp(app);
app.use("/api/domains", domainRoutes);
app.use("/api/domains/router", domainRouterRoutes);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function sessionHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

const MCP_HEADERS = {
  Accept: "application/json, text/event-stream",
};

function mcpText(res) {
  return JSON.stringify(typeof res.body === "string" ? JSON.parse(res.body) : res.body);
}

function parseMcpPayload(res) {
  const body = typeof res.body === "string" ? JSON.parse(res.body) : res.body;
  const text = body?.result?.content?.[0]?.text;
  if (typeof text === "string") {
    try {
      return JSON.parse(text);
    } catch (_err) {
      return { raw: text };
    }
  }
  return body;
}

async function mcpCall(secret, method, params, id = 1) {
  const res = await request(app)
    .post("/api/mcp")
    .set("Authorization", `Bearer ${secret}`)
    .set(MCP_HEADERS)
    .send({ jsonrpc: "2.0", id, method, params });
  return res;
}

async function mcpTool(secret, name, args, id = 1) {
  return mcpCall(secret, "tools/call", { name, arguments: args }, id);
}

describe("new customer integration flow", () => {
  const saved = {
    teams: process.env.ACCOUNT_TEAMS_ENABLED,
    mcpTools: process.env.MCP_SITE_TOOLS_ENABLED,
    drafts: process.env.SITE_DRAFTS_ENABLED,
    domainProvider: process.env.DOMAIN_PROVIDER,
    superEmail: process.env.SUPER_ADMIN_EMAIL,
    superHash: process.env.SUPER_ADMIN_PASSWORD_HASH,
    cfToken: process.env.CLOUDFLARE_API_TOKEN,
    cfZone: process.env.CLOUDFLARE_ZONE_ID,
    cfOrigin: process.env.CF_SAAS_FALLBACK_ORIGIN,
  };

  beforeEach(async () => {
    resetPublicApiRateLimits();
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.DOMAIN_PROVIDER = "cloudflare";
    process.env.CLOUDFLARE_API_TOKEN = "test-token";
    process.env.CLOUDFLARE_ZONE_ID = "zone-test";
    process.env.CF_SAAS_FALLBACK_ORIGIN = "origin.test";
    process.env.SUPER_ADMIN_EMAIL = "super@example.test";
    process.env.SUPER_ADMIN_PASSWORD_HASH = await bcrypt.hash("super-secret", 4);
  });

  afterAll(() => {
    if (saved.teams === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = saved.teams;
    if (saved.mcpTools === undefined) delete process.env.MCP_SITE_TOOLS_ENABLED;
    else process.env.MCP_SITE_TOOLS_ENABLED = saved.mcpTools;
    if (saved.drafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = saved.drafts;
    if (saved.domainProvider === undefined) delete process.env.DOMAIN_PROVIDER;
    else process.env.DOMAIN_PROVIDER = saved.domainProvider;
    if (saved.superEmail === undefined) delete process.env.SUPER_ADMIN_EMAIL;
    else process.env.SUPER_ADMIN_EMAIL = saved.superEmail;
    if (saved.superHash === undefined) delete process.env.SUPER_ADMIN_PASSWORD_HASH;
    else process.env.SUPER_ADMIN_PASSWORD_HASH = saved.superHash;
    if (saved.cfToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = saved.cfToken;
    if (saved.cfZone === undefined) delete process.env.CLOUDFLARE_ZONE_ID;
    else process.env.CLOUDFLARE_ZONE_ID = saved.cfZone;
    if (saved.cfOrigin === undefined) delete process.env.CF_SAAS_FALLBACK_ORIGIN;
    else process.env.CF_SAAS_FALLBACK_ORIGIN = saved.cfOrigin;
  });

  it("ensures a unique sparse createdFromOwner_1 index in MongoDB (Account.js schema.index)", async () => {
    await Account.createCollection();
    await ensureAccountsCreatedFromOwnerIndex();
    const indexes = await Account.collection.indexes();
    const row = indexes.find((idx) => idx.name === INDEX_NAME || idx.key?.createdFromOwner === 1);
    expect(row).toBeDefined();
    expect(isSatisfiedIndex(row)).toBe(true);
    expect(row.unique).toBe(true);
    expect(row.sparse).toBe(true);
  });

  it("runs signup → MCP site lifecycle → plan limit → foreign admin workspace → domain metadata", async () => {
    const tag = nonce();
    const email = `new.customer.${tag}@example.test`;
    const username = `nc_${tag}`;
    const password = "synthetic-password";

    const signup = await request(app).post("/api/auth/signup").send({
      name: "New Customer",
      username,
      email,
      password,
    });
    expect(signup.status).toBe(201);
    expect(signup.body.token).toBeTruthy();
    const sessionToken = signup.body.token;

    const user = await User.findOne({ email }).lean();
    expect(user).toBeTruthy();

    const keyRes = await request(app)
      .post("/api/developer/api-keys")
      .set(sessionHeader(sessionToken))
      .send({ name: "Integration", scopes: ["sites:read", "sites:write"] });
    expect(keyRes.status).toBe(201);
    const apiSecret = keyRes.body.secret;
    expect(apiSecret).toBeTruthy();

    const init = await mcpCall(apiSecret, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "integration", version: "1.0.0" },
    });
    expect(init.status).toBe(200);

    const toolList = await mcpCall(apiSecret, "tools/list", {});
    expect(toolList.status).toBe(200);
    const listed = mcpText(toolList);
    expect(listed).toContain("create_site");
    expect(listed).toContain("submit_for_publish");

    const created = await mcpTool(apiSecret, "create_site", {
      template: "agent",
      title: "My first site",
    });
    expect(created.status).toBe(200);
    const createdPayload = parseMcpPayload(created);
    const siteId = createdPayload?.site?.id || createdPayload?.site?.siteId;
    expect(siteId).toBeTruthy();

    const portfolio = await Portfolio.findById(siteId).lean();
    expect(portfolio?.account).toBeTruthy();
    const workspace = await Account.findById(portfolio.account).lean();
    expect(workspace?.name).toBe("New Customer's workspace");
    expect(String(workspace.createdFromOwner)).toBe(String(user._id));
    const membership = await AccountMembership.findOne({
      account: workspace._id,
      user: user._id,
    }).lean();
    expect(membership?.role).toBe("account_admin");

    const portfolioType = templateToPortfolioType(portfolio.template);
    await User.findByIdAndUpdate(user._id, {
      $push: {
        portfolios: { portfolioId: siteId, portfolioType, isPublic: false },
      },
    });

    await mcpTool(apiSecret, "update_site_content", {
      siteId,
      content: { about: "Integration draft v1" },
    });
    await mcpTool(apiSecret, "submit_for_publish", { siteId });
    await mcpTool(apiSecret, "publish_site", { siteId });
    const versions = await mcpTool(apiSecret, "list_versions", { siteId });
    expect(versions.status).toBe(200);
    expect(mcpText(versions)).toContain("versionNumber");
    await mcpTool(apiSecret, "revert_version", { siteId, versionNumber: 1 });

    const blocked = await mcpTool(apiSecret, "create_site", {
      template: "agent",
      title: "Second site",
    });
    expect(blocked.status).toBe(200);
    expect(mcpText(blocked)).toMatch(/PLAN_LIMIT|plan_limit/i);
    const blockedPayload = parseMcpPayload(blocked);
    expect(blockedPayload.code || blockedPayload.raw || mcpText(blocked)).toMatch(
      /PLAN_LIMIT|plan_limit/i
    );

    const otherOwner = new mongoose.Types.ObjectId();
    const foreignTeam = await Account.create({
      name: "Other team",
      createdBy: otherOwner,
    });
    await AccountMembership.create({
      account: foreignTeam._id,
      user: user._id,
      email,
      role: "account_admin",
      status: "active",
    });
    const personal = await Account.findOne({ createdFromOwner: user._id }).lean();
    expect(personal).toBeTruthy();
    expect(String(personal._id)).not.toBe(String(foreignTeam._id));

    const domainName = `integration-${tag}.example.com`;
    const addDomain = await request(app)
      .post("/api/domains/custom")
      .set(sessionHeader(sessionToken))
      .send({ domain: domainName, portfolioId: siteId });
    expect(addDomain.status).toBe(200);

    const userAfterAdd = await User.findById(user._id).lean();
    const stored = (userAfterAdd.domains || []).find((d) => d.domain === domainName);
    expect(stored?.hostingProvider).toBe("cloudflare");
    expect(stored?.dnsRecords?.length).toBeGreaterThan(0);

    const routes = await request(app).get("/api/domains/router").set(sessionHeader(sessionToken));
    expect(routes.status).toBe(200);
    const route = routes.body.find((r) => r.domain === domainName);
    expect(route?._id).toBeTruthy();

    const patch = await request(app)
      .patch(`/api/domains/router/${route._id}`)
      .set(sessionHeader(sessionToken))
      .send({ portfolioId: siteId });
    expect(patch.status).toBe(200);

    const userAfterPatch = await User.findById(user._id).lean();
    const after = (userAfterPatch.domains || []).find((d) => d.domain === domainName);
    expect(after?.hostingProvider).toBe("cloudflare");
    expect(after?.dnsRecords?.length).toBeGreaterThan(0);
    expect(after?.dnsInstructions).toBeTruthy();
  });

  it("returns 201 from signup when workspace account provisioning fails", async () => {
    const AccountModel = require("../modules/account-teams/models/Account");
    const spy = jest
      .spyOn(AccountModel, "findOneAndUpdate")
      .mockRejectedValueOnce(new Error("db unavailable"));
    const email = `fail.provision.${nonce()}@example.test`;
    const res = await request(app).post("/api/auth/signup").send({
      name: "Provision Fail",
      username: `pf_${nonce()}`,
      email,
      password: "synthetic-password",
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTruthy();
    spy.mockRestore();
  });

  it("authenticates super admin via SUPER_ADMIN_EMAIL and password hash", async () => {
    const login = await request(app).post("/api/auth/super-admin/login").send({
      email: "super@example.test",
      password: "super-secret",
    });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
    const decoded = jwt.decode(login.body.token);
    expect(decoded?.kind).toBe("super_admin");
  });
});