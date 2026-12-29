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
  });
});