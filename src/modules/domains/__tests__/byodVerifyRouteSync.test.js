const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

jest.mock("../cloudflare.service", () => ({
  name: "cloudflare",
  addDomain: jest.fn(),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn(),
}));

jest.mock("../vercel.service", () => ({
  addDomain: jest.fn(),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn(),
}));

const cloudflareService = require("../cloudflare.service");
const vercelService = require("../vercel.service");
const User = require("../../../shared/models/User");
const DomainRoute = require("../DomainRouter/DomainRouter.model");
const domainService = require("../domain.service");
const { updateDomainRoute } = require("../DomainRouter/DomainRouter.controller");

const FLAG = "FEATURE_BYOD_VERIFY_ROUTE_SYNC_ENABLED";
const savedFlag = process.env[FLAG];

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function patchApp(user) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.patch("/routes/:id", updateDomainRoute);
  return app;
}

describe("BYOD verify route sync", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    cloudflareService.verifyDomain.mockResolvedValue({ verified: true });
    vercelService.verifyDomain.mockResolvedValue({ verified: true });
  });

  afterEach(async () => {
    await DomainRoute.deleteMany({});
    await User.deleteMany({});
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("verifyDNS activates matching DomainRoute for the owner", async () => {
      const portfolioId = new mongoose.Types.ObjectId();
      const id = nonce();
      const user = await User.create({
        username: `sync_${id}`,
        email: `sync.${id}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${id}`,
        practiceId: `pid_${id}`,
        role: "customer",
        domains: [
          {
            domain: "sync-verify.example.test",
            type: "byod",
            status: "pending",
            dnsConfigured: false,
            portfolioId,
          },
        ],
      });

      await DomainRoute.create({
        domain: "sync-verify.example.test",
        userId: user._id,
        portfolioId,
        isActive: false,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = mockRes();
      await domainService.verifyDNS(
        { user: { _id: user._id }, params: { domain: "sync-verify.example.test" } },
        res
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(vercelService.verifyDomain).toHaveBeenCalledWith("sync-verify.example.test");

      const route = await DomainRoute.findOne({ domain: "sync-verify.example.test" }).lean();
      expect(route.isActive).toBe(true);
    });

    it("verifyDNS leaves DomainRoute unchanged when verification fails", async () => {
      vercelService.verifyDomain.mockResolvedValue({
        verified: false,
        verification: { type: "TXT", name: "_vercel", value: "x" },
      });

      const id = nonce();
      const user = await User.create({
        username: `fail_${id}`,
        email: `fail.${id}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${id}`,
        practiceId: `pid_${id}`,
        role: "customer",
        domains: [
          {
            domain: "sync-fail.example.test",
            type: "byod",
            status: "pending",
            dnsConfigured: false,
          },
        ],
      });

      await DomainRoute.create({
        domain: "sync-fail.example.test",
        userId: user._id,
        isActive: true,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = mockRes();
      await domainService.verifyDNS(
        { user: { _id: user._id }, params: { domain: "sync-fail.example.test" } },
        res
      );

      expect(res.status).toHaveBeenCalledWith(400);
      const route = await DomainRoute.findOne({ domain: "sync-fail.example.test" }).lean();
      expect(route.isActive).toBe(false);
    });

    it("route update with portfolio verify syncs isActive from provider", async () => {
      const portfolioId = new mongoose.Types.ObjectId();
      const user = {
        _id: new mongoose.Types.ObjectId(),
        portfolios: [{ portfolioId, portfolioType: "agent" }],
      };
      await User.create({
        _id: user._id,
        username: `patch_${nonce()}`,
        email: `patch_${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
        portfolios: user.portfolios,
      });

      const route = await DomainRoute.create({
        domain: "patch-sync.example.test",
        userId: user._id,
        isActive: false,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = await request(patchApp(user))
        .patch(`/routes/${route._id}`)
        .send({ portfolioId: portfolioId.toString() });

      expect(res.status).toBe(200);
      expect(vercelService.verifyDomain).toHaveBeenCalledWith("patch-sync.example.test");

      const refreshed = await DomainRoute.findById(route._id).lean();
      expect(refreshed.isActive).toBe(true);
      expect(String(refreshed.portfolioId)).toBe(portfolioId.toString());
    });
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("parity when flag %s", (_label, value) => {
    beforeEach(() => {
      if (value === undefined) delete process.env[FLAG];
      else process.env[FLAG] = value;
    });

    it("verifyDNS does not flip DomainRoute isActive", async () => {
      const id = nonce();
      const user = await User.create({
        username: `parity_${id}`,
        email: `parity.${id}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${id}`,
        practiceId: `pid_${id}`,
        role: "customer",
        domains: [
          {
            domain: "parity-off.example.test",
            type: "byod",
            status: "pending",
            dnsConfigured: false,
          },
        ],
      });

      await DomainRoute.create({
        domain: "parity-off.example.test",
        userId: user._id,
        isActive: false,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = mockRes();
      await domainService.verifyDNS(
        { user: { _id: user._id }, params: { domain: "parity-off.example.test" } },
        res
      );

      expect(res.status).toHaveBeenCalledWith(200);
      const route = await DomainRoute.findOne({ domain: "parity-off.example.test" }).lean();
      expect(route.isActive).toBe(false);
    });
  });
});