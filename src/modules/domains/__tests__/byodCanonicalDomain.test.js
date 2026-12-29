const mongoose = require("mongoose");
const request = require("supertest");
const express = require("express");

jest.mock("../cloudflare.service", () => ({
  name: "cloudflare",
  addDomain: jest.fn(),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../vercel.service", () => ({
  addDomain: jest.fn().mockResolvedValue({ verified: false, verification: null }),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn().mockResolvedValue(undefined),
}));

const vercelService = require("../vercel.service");
const DomainRoute = require("../DomainRouter/DomainRouter.model");
const domainService = require("../domain.service");
const User = require("../../../shared/models/User");
const { getMyDomainRoutes, updateDomainRoute } = require("../DomainRouter/DomainRouter.controller");
const {
  findUserDomainByHostname,
  hostnamesMatchForUserDomain,
} = require("../DomainRouter/utils/domainHelpers");

const FLAG = "FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED";
const savedFlag = process.env[FLAG];

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  if (req.body?.user) {
    req.user = req.body.user;
    delete req.body.user;
  }
  next();
});
app.post("/api/domains/custom", domainService.configureCustomDomain);
app.post("/api/domains/router/verify/:domain", domainService.verifyDNS);
app.get("/api/domains/router", getMyDomainRoutes);
app.patch("/api/domains/router/:id", updateDomainRoute);

function buildUser() {
  const portfolioId = new mongoose.Types.ObjectId();
  return {
    _id: new mongoose.Types.ObjectId(),
    portfolios: [{ portfolioId, portfolioType: "agent" }],
    portfolioId,
  };
}

describe("BYOD canonical domain", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await DomainRoute.deleteMany({});
    vercelService.addDomain.mockResolvedValue({ verified: false, verification: null });
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
  });

  describe("domainHelpers", () => {
    it("prefers an exact hostname match when both apex and www are stored", () => {
      const domains = [
        { domain: "portfolio.example.com", status: "active" },
        { domain: "www.portfolio.example.com", status: "pending_verification" },
      ];
      expect(findUserDomainByHostname(domains, "www.portfolio.example.com").domain).toBe(
        "www.portfolio.example.com"
      );
      expect(findUserDomainByHostname(domains, "portfolio.example.com").domain).toBe(
        "portfolio.example.com"
      );
      expect(hostnamesMatchForUserDomain("www.a.test", "a.test")).toBe(true);
    });
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("flag off parity (%s)", (_label, value) => {
    beforeEach(() => {
      if (value === undefined) delete process.env[FLAG];
      else process.env[FLAG] = value;
    });

    it("keeps www on configure response when adding a www hostname", async () => {
      const user = buildUser();
      const res = await request(app)
        .post("/api/domains/custom")
        .send({
          user,
          domain: "www.parity-apex-off.example.test",
          portfolioId: user.portfolioId.toString(),
        });
      expect(res.status).toBe(200);
      expect(res.body.domain).toBe("www.parity-apex-off.example.test");
      expect(vercelService.addDomain).toHaveBeenCalledWith("www.parity-apex-off.example.test");
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("stores apex for www BYOD configure and returns DNS records", async () => {
      const user = buildUser();
      const res = await request(app)
        .post("/api/domains/custom")
        .send({
          user,
          domain: "www.portfolio.example.test",
          portfolioId: user.portfolioId.toString(),
        });
      expect(res.status).toBe(200);
      expect(res.body.domain).toBe("portfolio.example.test");
      expect(res.body.records).toBeDefined();
      expect(vercelService.addDomain).toHaveBeenCalledWith("portfolio.example.test");
      const route = await DomainRoute.findOne({ userId: user._id }).lean();
      expect(route.domain).toBe("portfolio.example.test");
    });

    it("rolls back only the current user route on provider failure", async () => {
      const user = buildUser();
      const otherUser = new mongoose.Types.ObjectId();
      await DomainRoute.create({
        domain: "other-tenant.example.test",
        userId: otherUser,
        isActive: true,
        createdBy: otherUser,
        updatedBy: otherUser,
      });
      vercelService.addDomain.mockRejectedValueOnce(Object.assign(new Error("provider down"), { statusCode: 502 }));

      const res = await request(app)
        .post("/api/domains/custom")
        .send({
          user,
          domain: "www.rollback-canonical.example.test",
          portfolioId: user.portfolioId.toString(),
        });
      expect(res.status).toBe(502);
      const ownRoute = await DomainRoute.findOne({ userId: user._id }).lean();
      expect(ownRoute).toBeNull();
      const otherRoute = await DomainRoute.findOne({ userId: otherUser }).lean();
      expect(otherRoute).not.toBeNull();
    });

    it("verifies legacy www records using either hostname form", async () => {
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
            domain: "www.legacy.example.test",
            type: "byod",
            status: "pending",
            dnsConfigured: false,
          },
        ],
      });

      const mockRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      await domainService.verifyDNS(
        { user: { _id: user._id }, params: { domain: "legacy.example.test" } },
        mockRes
      );
      expect(mockRes.status).toHaveBeenCalledWith(200);
      expect(vercelService.verifyDomain).toHaveBeenCalledWith("www.legacy.example.test");
    });
  });
});