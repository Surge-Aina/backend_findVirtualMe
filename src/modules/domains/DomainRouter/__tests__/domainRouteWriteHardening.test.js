const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

jest.mock("../../cloudflare.service", () => ({
  name: "cloudflare",
  addDomain: jest.fn(),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn(),
}));

jest.mock("../../vercel.service", () => ({
  addDomain: jest.fn(),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn(),
}));

const cloudflareService = require("../../cloudflare.service");
const vercelService = require("../../vercel.service");
const DomainRoute = require("../DomainRouter.model");
const User = require("../../../../shared/models/User");
const {
  createDomainRoute,
  updateDomainRoute,
  domainLookup,
} = require("../DomainRouter.controller");

const FLAG = "FEATURE_DOMAIN_ROUTE_WRITE_HARDENING_ENABLED";
const PROVIDER = "DOMAIN_PROVIDER";
const savedFlag = process.env[FLAG];
const savedProvider = process.env[PROVIDER];

function testApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.post("/routes", createDomainRoute);
  app.patch("/routes/:id", updateDomainRoute);
  app.get("/lookup", domainLookup);
  return app;
}

function buildUser() {
  const portfolioId = new mongoose.Types.ObjectId();
  return {
    _id: new mongoose.Types.ObjectId(),
    portfolios: [{ portfolioId, portfolioType: "agent" }],
    portfolioId,
  };
}

describe("domain route write hardening", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await DomainRoute.deleteMany({});
    await User.deleteMany({});
    cloudflareService.verifyDomain.mockResolvedValue({ verified: true });
    vercelService.verifyDomain.mockResolvedValue({ verified: true });
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
    if (savedProvider === undefined) delete process.env[PROVIDER];
    else process.env[PROVIDER] = savedProvider;
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("parity when flag off (%s)", (_label, value) => {
    beforeEach(() => {
      if (value === undefined) delete process.env[FLAG];
      else process.env[FLAG] = value;
    });

    it("creates a route without strict hostname validation", async () => {
      const user = buildUser();
      const res = await request(testApp(user))
        .post("/routes")
        .send({ domain: "www.parity-route-off.example.test", portfolioId: user.portfolioId.toString() });
      expect(res.status).toBe(201);
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
      process.env[PROVIDER] = "cloudflare";
    });

    it("rejects reserved platform hosts on create without writing", async () => {
      const user = buildUser();
      const before = await DomainRoute.countDocuments();
      const res = await request(testApp(user))
        .post("/routes")
        .send({ domain: "findvirtual.me", portfolioId: user.portfolioId.toString() });
      expect(res.status).toBe(400);
      expect(await DomainRoute.countDocuments()).toBe(before);
    });

    it("reattaches with Cloudflare verify and keeps route active when verified", async () => {
      const user = buildUser();
      await User.create({
        _id: user._id,
        username: `u_${Date.now()}`,
        email: `u_${Date.now()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${Date.now()}`,
        practiceId: `pid_${Date.now()}`,
        role: "customer",
        domains: [
          {
            domain: "attach.example.test",
            type: "byod",
            status: "pending",
            dnsConfigured: false,
            hostingProvider: "cloudflare",
            dnsRecords: [{ type: "TXT", name: "@", value: "old" }],
          },
        ],
      });
      const route = await DomainRoute.create({
        domain: "attach.example.test",
        userId: user._id,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({ portfolioId: user.portfolioId.toString() });

      expect(res.status).toBe(200);
      expect(cloudflareService.verifyDomain).toHaveBeenCalledWith("attach.example.test");
      expect(vercelService.verifyDomain).not.toHaveBeenCalled();
      expect(res.body.isActive).toBe(true);
    });

    it("deactivates route when hostname changes until verified", async () => {
      const user = buildUser();
      const route = await DomainRoute.create({
        domain: "old-name.example.test",
        userId: user._id,
        portfolioId: user.portfolioId,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });
      cloudflareService.verifyDomain.mockResolvedValueOnce({ verified: false });

      const res = await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({
          domain: "new-name.example.test",
          portfolioId: user.portfolioId.toString(),
        });

      expect(res.status).toBe(200);
      expect(res.body.domain).toBe("new-name.example.test");
      expect(res.body.isActive).toBe(false);
    });

    it("treats www and apex as the same hostname when renaming", async () => {
      const user = buildUser();
      const route = await DomainRoute.create({
        domain: "stable.example.test",
        userId: user._id,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });
      const res = await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({ domain: "www.stable.example.test" });
      expect(res.status).toBe(200);
      expect(res.body.domain).toBe("stable.example.test");
      expect(res.body.isActive).toBe(true);
    });

    it("returns 400 for invalid lookup query types", async () => {
      const res = await request(testApp(buildUser())).get("/lookup?domain[0]=a.example.test");
      expect(res.status).toBe(400);
    });

    it("lookup still resolves an active mapped domain", async () => {
      const user = buildUser();
      await DomainRoute.create({
        domain: "lookup.example.test",
        userId: user._id,
        portfolioId: user.portfolioId,
        portfolioType: "agent",
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });
      const res = await request(testApp(user)).get("/lookup?domain=lookup.example.test");
      expect(res.status).toBe(200);
      expect(res.body.portfolioId).toBeDefined();
    });

    it("rejects null or empty portfolioId with 400", async () => {
      const user = buildUser();
      const route = await DomainRoute.create({
        domain: "portfolio-id.example.test",
        userId: user._id,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });
      for (const body of [{ portfolioId: null }, { portfolioId: "" }]) {
        const res = await request(testApp(user)).patch(`/routes/${route._id}`).send(body);
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/portfolioId/i);
      }
    });

    it("does not remove user domain record when rename fails portfolio ownership", async () => {
      const user = buildUser();
      const strangerPortfolio = new mongoose.Types.ObjectId();
      await User.create({
        _id: user._id,
        username: `rename_${Date.now()}`,
        email: `rename_${Date.now()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_rename_${Date.now()}`,
        practiceId: `pid_rename_${Date.now()}`,
        role: "customer",
        portfolios: user.portfolios,
        domains: [
          {
            domain: "keep-record.example.test",
            type: "byod",
            status: "active",
            hostingProvider: "vercel",
          },
        ],
      });
      const route = await DomainRoute.create({
        domain: "keep-record.example.test",
        userId: user._id,
        portfolioId: user.portfolioId,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({ domain: "failed-rename.example.test", portfolioId: strangerPortfolio.toString() });

      expect(res.status).toBe(403);
      const stored = await User.findById(user._id).select("domains").lean();
      expect(stored.domains.some((d) => d.domain === "keep-record.example.test")).toBe(true);
      const unchanged = await DomainRoute.findById(route._id);
      expect(unchanged.domain).toBe("keep-record.example.test");
    });

    it("preserves domain record type across rename", async () => {
      const user = buildUser();
      await User.create({
        _id: user._id,
        username: `type_${Date.now()}`,
        email: `type_${Date.now()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_type_${Date.now()}`,
        practiceId: `pid_type_${Date.now()}`,
        role: "customer",
        portfolios: user.portfolios,
        domains: [
          {
            domain: "typed-old.example.test",
            type: "byod",
            status: "pending",
            hostingProvider: "vercel",
          },
        ],
      });
      const route = await DomainRoute.create({
        domain: "typed-old.example.test",
        userId: user._id,
        portfolioId: user.portfolioId,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });

      await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({ domain: "typed-new.example.test", portfolioId: user.portfolioId.toString() });

      const stored = await User.findById(user._id).select("domains").lean();
      const entry = stored.domains.find((d) => d.domain === "typed-new.example.test");
      expect(entry?.type).toBe("byod");
      expect(entry?.hostingProvider).toBe("cloudflare");
    });

    it("keeps legacy hostingProvider when portfolio reattaches without rename", async () => {
      const user = buildUser();
      await User.create({
        _id: user._id,
        username: `prov_${Date.now()}`,
        email: `prov_${Date.now()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_prov_${Date.now()}`,
        practiceId: `pid_prov_${Date.now()}`,
        role: "customer",
        portfolios: user.portfolios,
        domains: [
          {
            domain: "legacy-prov.example.test",
            type: "platform",
            status: "pending",
            hostingProvider: "vercel",
          },
        ],
      });
      const route = await DomainRoute.create({
        domain: "legacy-prov.example.test",
        userId: user._id,
        isActive: false,
        createdBy: user._id,
        updatedBy: user._id,
      });

      await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({ portfolioId: user.portfolioId.toString() });

      const stored = await User.findById(user._id).select("domains").lean();
      const entry = stored.domains.find((d) => d.domain === "legacy-prov.example.test");
      expect(entry?.hostingProvider).toBe("vercel");
    });

    it("does not reactivate route when isActive false is requested even if verify succeeds", async () => {
      const user = buildUser();
      const route = await DomainRoute.create({
        domain: "stay-inactive.example.test",
        userId: user._id,
        isActive: false,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({ portfolioId: user.portfolioId.toString(), isActive: false });

      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(false);
    });
  });

  describe("flag off update errors", () => {
    beforeEach(() => {
      delete process.env[FLAG];
    });

    it("returns generic 500 without exposing internal error text", async () => {
      const user = buildUser();
      const route = await DomainRoute.create({
        domain: "err-off.example.test",
        userId: user._id,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });
      const saveSpy = jest.spyOn(DomainRoute.prototype, "save").mockRejectedValueOnce(
        Object.assign(new Error("secret db detail"), { status: 500 })
      );

      const res = await request(testApp(user))
        .patch(`/routes/${route._id}`)
        .send({ notes: "touch" });

      saveSpy.mockRestore();
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ message: "Server error" });
    });
  });
});