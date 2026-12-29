/**
 * MCP self-onboarding lifecycle with BYOD attach for owner-scoped portfolios.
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
jest.mock("../modules/domains/cloudflare.service", () => ({
  name: "cloudflare",
  addDomain: jest.fn().mockResolvedValue({
    verified: false,
    dnsRecords: [{ type: "CNAME", host: "www.example.test", value: "customers.findvirtual.me" }],
    apexGuidance: { redirectWwwTo: "www.example.test" },
  }),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn().mockResolvedValue(undefined),
}));

const express = require("express");
const request = require("supertest");
const Portfolio = require("../modules/portfolios/models/Portfolio");
const User = require("../shared/models/User");
const authHttpRoutes = require("../modules/auth/auth.http.routes");
const developerKeys = require("../modules/public-api/developerKeys.routes");
const portfolioRoutes = require("../modules/portfolios/portfolio.routes");
const publicPortfolioRoutes = require("../modules/portfolios/publicPortfolios/publicPortfolios.routes");
const domainRoutes = require("../modules/domains/domains.routes");
const { mountPublicApi } = require("../modules/public-api/mount");
const { mountMcp } = require("../modules/public-api/mcp");
const { resetPublicApiRateLimits } = require("../modules/public-api/rateLimit");
const { templateToPortfolioType } = require("../shared/utils/templateToPortfolioType");

const app = express();
app.use(express.json());
app.use("/api/auth", authHttpRoutes);
app.use("/api/developer/api-keys", developerKeys);
app.use("/api/portfolios", portfolioRoutes);
app.use("/api/portfolios/public", publicPortfolioRoutes);
mountPublicApi(app);
mountMcp(app);
app.use("/api/domains", domainRoutes);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function sessionHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

const MCP_HEADERS = { Accept: "application/json, text/event-stream" };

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

async function mcpTool(secret, name, args, id = 1) {
  return request(app)
    .post("/api/mcp")
    .set("Authorization", `Bearer ${secret}`)
    .set(MCP_HEADERS)
    .send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
}

describe("selfOnboarding MCP lifecycle BYOD attach", () => {
  const saved = {
    teams: process.env.ACCOUNT_TEAMS_ENABLED,
    mcpTools: process.env.MCP_SITE_TOOLS_ENABLED,
    drafts: process.env.SITE_DRAFTS_ENABLED,
    domainTools: process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED,
    byodAttach: process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED,
    domainProvider: process.env.DOMAIN_PROVIDER,
    cfToken: process.env.CLOUDFLARE_API_TOKEN,
    cfZone: process.env.CLOUDFLARE_ZONE_ID,
    cfOrigin: process.env.CF_SAAS_FALLBACK_ORIGIN,
  };

  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.ACCOUNT_TEAMS_ENABLED = "false";
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED = "true";
    process.env.DOMAIN_PROVIDER = "cloudflare";
    process.env.CLOUDFLARE_API_TOKEN = "test-token";
    process.env.CLOUDFLARE_ZONE_ID = "zone-test";
    process.env.CF_SAAS_FALLBACK_ORIGIN = "origin.test";
  });

  afterAll(() => {
    Object.entries(saved).forEach(([key, value]) => {
      const envKey =
        key === "teams"
          ? "ACCOUNT_TEAMS_ENABLED"
          : key === "mcpTools"
            ? "MCP_SITE_TOOLS_ENABLED"
            : key === "drafts"
              ? "SITE_DRAFTS_ENABLED"
              : key === "domainTools"
                ? "FEATURE_MCP_DOMAIN_TOOLS_ENABLED"
                : key === "byodAttach"
                  ? "FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED"
                  : key === "domainProvider"
                    ? "DOMAIN_PROVIDER"
                    : key === "cfToken"
                      ? "CLOUDFLARE_API_TOKEN"
                      : key === "cfZone"
                        ? "CLOUDFLARE_ZONE_ID"
                        : "CF_SAAS_FALLBACK_ORIGIN";
      if (value === undefined) delete process.env[envKey];
      else process.env[envKey] = value;
    });
  });

  async function signupCustomer() {
    const tag = nonce();
    const email = `mcp.byod.${tag}@example.test`;
    const signup = await request(app).post("/api/auth/signup").send({
      name: "MCP Owner",
      username: `mb_${tag}`,
      email,
      password: "synthetic-password",
    });
    expect(signup.status).toBe(201);
    const sessionToken = signup.body.token;
    const user = await User.findOne({ email }).lean();
    const keyRes = await request(app)
      .post("/api/developer/api-keys")
      .set(sessionHeader(sessionToken))
      .send({ name: "Lifecycle", scopes: ["sites:read", "sites:write"] });
    expect(keyRes.status).toBe(201);
    return { sessionToken, user, apiSecret: keyRes.body.secret, tag };
  }

  it("flag on: create, MCP edit, publish, public read, BYOD attach, and revert", async () => {
    process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = "true";
    const { sessionToken, user, apiSecret, tag } = await signupCustomer();

    const created = await mcpTool(apiSecret, "create_site", { template: "agent", title: "Lifecycle Site" });
    expect(created.status).toBe(200);
    const siteId = parseMcpPayload(created)?.site?.id;
    expect(siteId).toBeTruthy();

    const edited = await mcpTool(apiSecret, "update_site_content", {
      siteId,
      content: { about: "Lifecycle draft body" },
    });
    expect(edited.status).toBe(200);

    await mcpTool(apiSecret, "submit_for_publish", { siteId });
    const published = await mcpTool(apiSecret, "publish_site", { siteId });
    expect(published.status).toBe(200);

    const portfolio = await Portfolio.findById(siteId).lean();
    const portfolioType = templateToPortfolioType(portfolio.template);
    const publicRead = await request(app).get(`/api/portfolios/public/${portfolioType}/${siteId}`);
    expect(publicRead.status).toBe(200);
    expect(JSON.stringify(publicRead.body)).toContain("Lifecycle draft body");

    const domainName = `byod-life-${tag}.example.test`;
    const addDomain = await request(app)
      .post("/api/domains/custom")
      .set(sessionHeader(sessionToken))
      .send({ domain: domainName, portfolioId: siteId });
    expect(addDomain.status).toBe(200);

    const reverted = await mcpTool(apiSecret, "revert_version", { siteId, versionNumber: 1 });
    expect(reverted.status).toBe(200);
    expect(await User.findById(user._id).lean().then((u) => (u.portfolios || []).length)).toBe(0);
  });

  it("flag on: attaches domain to MCP-created portfolio without user.portfolios entry", async () => {
    process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = "true";
    const { sessionToken, user, apiSecret, tag } = await signupCustomer();

    const created = await mcpTool(apiSecret, "create_site", { template: "agent", title: "BYOD Site" });
    expect(created.status).toBe(200);
    const siteId = parseMcpPayload(created)?.site?.id;
    expect(siteId).toBeTruthy();

    const ownerRow = await User.findById(user._id).lean();
    expect(ownerRow.portfolios || []).toHaveLength(0);

    const domainName = `byod-mcp-${tag}.example.test`;
    const addDomain = await request(app)
      .post("/api/domains/custom")
      .set(sessionHeader(sessionToken))
      .send({ domain: domainName, portfolioId: siteId });
    expect(addDomain.status).toBe(200);

    const listed = await mcpTool(apiSecret, "list_domains", { siteId });
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).toContain(domainName);
  });

  it("flag off: rejects BYOD attach when portfolio is missing from user.portfolios", async () => {
    delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    const { sessionToken, apiSecret, tag } = await signupCustomer();

    const created = await mcpTool(apiSecret, "create_site", { template: "agent", title: "Blocked" });
    const siteId = parseMcpPayload(created)?.site?.id;

    const denied = await request(app)
      .post("/api/domains/custom")
      .set(sessionHeader(sessionToken))
      .send({ domain: `byod-off-${tag}.example.test`, portfolioId: siteId });
    expect(denied.status).toBe(403);
  });

  it("flag off: legacy user.portfolios entry still attaches", async () => {
    delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    const { sessionToken, user, apiSecret, tag } = await signupCustomer();

    const created = await mcpTool(apiSecret, "create_site", { template: "agent", title: "Legacy list" });
    const siteId = parseMcpPayload(created)?.site?.id;
    const portfolio = await Portfolio.findById(siteId).lean();
    await User.findByIdAndUpdate(user._id, {
      $push: {
        portfolios: {
          portfolioId: siteId,
          portfolioType: templateToPortfolioType(portfolio.template),
          isPublic: false,
        },
      },
    });

    const addDomain = await request(app)
      .post("/api/domains/custom")
      .set(sessionHeader(sessionToken))
      .send({ domain: `byod-legacy-${tag}.example.test`, portfolioId: siteId });
    expect(addDomain.status).toBe(200);
  });

  it("dashboard create path attaches with flag on without backfilling user.portfolios", async () => {
    process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = "true";
    const { sessionToken, user, tag } = await signupCustomer();

    const created = await request(app)
      .post("/api/portfolios")
      .set(sessionHeader(sessionToken))
      .send({ template: "healthcare", title: "Dashboard Site" });
    expect(created.status).toBe(201);
    const siteId = created.body.portfolio._id;

    const addDomain = await request(app)
      .post("/api/domains/custom")
      .set(sessionHeader(sessionToken))
      .send({ domain: `byod-dash-${tag}.example.test`, portfolioId: siteId });
    expect(addDomain.status).toBe(200);

    const ownerRow = await User.findById(user._id).lean();
    const linked = (ownerRow.portfolios || []).some(
      (p) => String(p.portfolioId) === String(siteId)
    );
    expect(linked).toBe(false);
  });
});