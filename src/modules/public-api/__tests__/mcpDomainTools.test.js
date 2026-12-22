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
const DomainRoute = require("../../domains/DomainRouter/DomainRouter.model");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { authenticateAccessToken } = require("../../marketplace/oauth.service");

const app = express();
app.use(express.json());
mountMcp(app);

const FORBIDDEN_SNIPPETS = ["paymentIntentId", "owner@example.test", "synthetic-notes", '"notes"'];

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser(label = "owner") {
  const id = nonce();
  return User.create({
    username: `mcp_dom_${label}_${id}`,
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

describe("MCP domain tools", () => {
  const snapshot = process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED;

  afterEach(() => {
    if (snapshot === undefined) delete process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED;
    else process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED = snapshot;
    authenticateAccessToken.mockReset();
  });

  describe("FEATURE_MCP_DOMAIN_TOOLS_ENABLED=false", () => {
    it.each([
      ["unset", undefined],
      ["false", "false"],
      ["TRUE", "TRUE"],
      ["1", "1"],
    ])("does not register tools when flag is %s", async (_label, value) => {
      if (value === undefined) delete process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED;
      else process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED = value;

      const user = await createUser();
      const key = await createKey({ userId: user._id, scopes: ["sites:read"], name: "DomOff" });
      const listed = await toolsList(key.secret);
      const text = JSON.stringify(listed.body);
      expect(text).not.toContain("list_domains");
      expect(text).not.toContain("get_domain_status");
    });
  });

  describe("FEATURE_MCP_DOMAIN_TOOLS_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_MCP_DOMAIN_TOOLS_ENABLED = "true";
    });

    it("lists only the owner's domains and enforces sites:read", async () => {
      const owner = await createUser("owner");
      const stranger = await createUser("stranger");
      const siteA = await Portfolio.create({
        owner: owner._id,
        slug: `a-${nonce()}`,
        title: "Site A",
        template: "agent",
        visibility: "private",
      });
      const siteB = await Portfolio.create({
        owner: owner._id,
        slug: `b-${nonce()}`,
        title: "Site B",
        template: "agent",
        visibility: "private",
      });
      await Portfolio.create({
        owner: stranger._id,
        slug: `x-${nonce()}`,
        title: "Foreign",
        template: "agent",
        visibility: "private",
      });

      await User.findByIdAndUpdate(owner._id, {
        $set: {
          domains: [
            {
              domain: "alpha.example.test",
              portfolioId: String(siteA._id),
              type: "byod",
              status: "pending",
              dnsConfigured: false,
              hostingProvider: "vercel",
              paymentIntentId: "pi_secret_123",
              failureReason: "provider failure",
              notes: "should-not-leak",
              dnsRecords: [{ type: "CNAME", name: "www", value: "cname.example.test" }],
              dnsInstructions: { summary: "Point CNAME to us" },
              apexGuidance: { note: "Use ALIAS at apex" },
            },
            {
              domain: "beta.example.test",
              portfolioId: String(siteB._id),
              type: "platform",
              status: "active",
              dnsConfigured: true,
              hostingProvider: "cloudflare",
            },
          ],
        },
      });

      await DomainRoute.create({
        domain: "route-only.example.test",
        userId: owner._id,
        portfolioId: siteB._id,
        isActive: true,
        notes: "synthetic-notes",
      });

      const readKey = await createKey({ userId: owner._id, scopes: ["sites:read"], name: "DomRead" });
      const listed = await callTool(readKey.secret, "list_domains", {});
      expect(listed.status).toBe(200);
      const listedText = JSON.stringify(listed.body);
      expect(listedText).toContain("alpha.example.test");
      expect(listedText).toContain("beta.example.test");
      expect(listedText).toContain("route-only.example.test");
      expect(listedText).not.toContain("Foreign");
      for (const snippet of FORBIDDEN_SNIPPETS) {
        expect(listedText).not.toContain(snippet);
      }
      expect(listedText).not.toContain(owner.email);
      expect(listedText).not.toContain(owner.username);

      const filtered = await callTool(readKey.secret, "list_domains", { siteId: String(siteA._id) });
      const filteredText = JSON.stringify(filtered.body);
      expect(filteredText).toContain("alpha.example.test");
      expect(filteredText).not.toContain("beta.example.test");

      const outOfScope = await callTool(readKey.secret, "list_domains", { siteId: String(siteB._id).slice(0, -1) });
      const outOfScopePayload =
        typeof outOfScope.body?.result?.content?.[0]?.text === "string"
          ? JSON.parse(outOfScope.body.result.content[0].text)
          : {};
      expect(outOfScopePayload.domains).toEqual([]);

      const noScopeKey = await createKey({ userId: owner._id, scopes: ["profile:read"], name: "NoScope" });
      const denied = await callTool(noScopeKey.secret, "list_domains", {});
      expect(JSON.stringify(denied.body)).toContain("insufficient_scope");
      expect(JSON.stringify(denied.body)).toContain("sites:read");
    });

    it("get_domain_status normalizes hostnames and hides foreign domains", async () => {
      const owner = await createUser("owner");
      const stranger = await createUser("stranger");
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `dom-${nonce()}`,
        title: "Domain Site",
        template: "agent",
        visibility: "private",
      });
      const foreignSite = await Portfolio.create({
        owner: stranger._id,
        slug: `for-${nonce()}`,
        title: "Foreign Site",
        template: "agent",
        visibility: "private",
      });

      await User.findByIdAndUpdate(owner._id, {
        $set: {
          domains: [
            {
              domain: "www.example.test",
              portfolioId: String(site._id),
              type: "byod",
              status: "pending",
              dnsConfigured: false,
              hostingProvider: "vercel",
              dnsRecords: [{ type: "CNAME", name: "www", value: "sites.example.test" }],
              dnsInstructions: { summary: "Add CNAME" },
              apexGuidance: { tip: "Use flattening" },
              registeredAt: new Date("2026-01-02T00:00:00.000Z"),
              expiresAt: new Date("2027-01-02T00:00:00.000Z"),
            },
          ],
        },
      });

      await User.findByIdAndUpdate(stranger._id, {
        $set: {
          domains: [
            {
              domain: "other.example.test",
              portfolioId: String(foreignSite._id),
              type: "byod",
              status: "active",
            },
          ],
        },
      });

      const key = await createKey({ userId: owner._id, scopes: ["sites:read"], name: "DomStatus" });
      const ok = await callTool(key.secret, "get_domain_status", { domain: "WWW.Example.Test" });
      const okText = JSON.stringify(ok.body);
      expect(okText).toContain("example.test");
      expect(okText).toContain("records");
      expect(okText).toContain("instructions");
      expect(okText).toContain("apexGuidance");
      expect(okText).not.toContain("hostingProvider");

      const foreign = await callTool(key.secret, "get_domain_status", { domain: "other.example.test" });
      expect(JSON.stringify(foreign.body)).toContain("not_found");
    });

    it("respects site-scoped tokens via onlySiteId", async () => {
      const owner = await createUser("pinned");
      const sitePinned = await Portfolio.create({
        owner: owner._id,
        slug: `pin-${nonce()}`,
        title: "Pinned",
        template: "agent",
        visibility: "private",
      });
      const siteOther = await Portfolio.create({
        owner: owner._id,
        slug: `oth-${nonce()}`,
        title: "Other",
        template: "agent",
        visibility: "private",
      });

      await User.findByIdAndUpdate(owner._id, {
        $set: {
          domains: [
            {
              domain: "pinned.example.test",
              portfolioId: String(sitePinned._id),
              status: "active",
              dnsConfigured: true,
            },
            {
              domain: "other.example.test",
              portfolioId: String(siteOther._id),
              status: "active",
              dnsConfigured: true,
            },
          ],
        },
      });

      authenticateAccessToken.mockResolvedValue({
        user: owner,
        scopes: ["sites:read"],
        installation: { _id: sitePinned._id, appId: "app_test", siteId: sitePinned._id },
      });

      const listed = await callTool("fvm_at_pinned_domain", "list_domains", {});
      const listedText = JSON.stringify(listed.body);
      expect(listedText).toContain("pinned.example.test");
      expect(listedText).not.toContain("other.example.test");

      const crossSite = await callTool("fvm_at_pinned_domain", "get_domain_status", {
        domain: "other.example.test",
      });
      expect(JSON.stringify(crossSite.body)).toContain("not_found");
    });

    it("stays strictly read-only (no writes)", async () => {
      const saveSpy = jest.spyOn(Portfolio.prototype, "save").mockRejectedValue(
        new Error("save must not run")
      );
      const userSaveSpy = jest.spyOn(User.prototype, "save").mockRejectedValue(
        new Error("user save must not run")
      );
      const updateOneSpy = jest.spyOn(User, "updateOne").mockRejectedValue(
        new Error("updateOne must not run")
      );
      const createSpy = jest.spyOn(DomainRoute, "create").mockRejectedValue(
        new Error("create must not run")
      );

      const owner = await createUser("readonly");
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `ro-${nonce()}`,
        title: "RO",
        template: "agent",
        visibility: "private",
      });
      await User.findByIdAndUpdate(owner._id, {
        $set: {
          domains: [
            {
              domain: "ro.example.test",
              portfolioId: String(site._id),
              status: "active",
              dnsConfigured: true,
            },
          ],
        },
      });

      const key = await createKey({ userId: owner._id, scopes: ["sites:read"], name: "ReadOnly" });
      const tools = await toolsList(key.secret);
      expect(JSON.stringify(tools.body)).toContain("list_domains");

      await callTool(key.secret, "list_domains", {});
      await callTool(key.secret, "get_domain_status", { domain: "ro.example.test" });

      saveSpy.mockRestore();
      userSaveSpy.mockRestore();
      updateOneSpy.mockRestore();
      createSpy.mockRestore();
    });
  });
});