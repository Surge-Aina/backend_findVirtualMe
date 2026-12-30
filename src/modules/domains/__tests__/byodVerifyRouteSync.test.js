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
const {
  updateDomainRoute,
  getMyDomainRoutes,
} = require("../DomainRouter/DomainRouter.controller");
const domainService = require("../domain.service");

const SYNC_FLAG = "FEATURE_BYOD_VERIFY_ROUTE_SYNC_ENABLED";
const HARDENING_FLAG = "FEATURE_DOMAIN_ROUTE_WRITE_HARDENING_ENABLED";
const CANONICAL_FLAG = "FEATURE_BYOD_CANONICAL_DOMAIN_ENABLED";
const PROVIDER_ENV = "DOMAIN_PROVIDER";

const saved = {
  [SYNC_FLAG]: process.env[SYNC_FLAG],
  [HARDENING_FLAG]: process.env[HARDENING_FLAG],
  [CANONICAL_FLAG]: process.env[CANONICAL_FLAG],
  [PROVIDER_ENV]: process.env[PROVIDER_ENV],
};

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
  app.get("/routes", getMyDomainRoutes);
  return app;
}

async function createUserWithDomain({ domain, portfolioId, status = "pending", dnsRecords }) {
  const id = nonce();
  const pid = portfolioId || new mongoose.Types.ObjectId();
  const user = await User.create({
    username: `sync_${id}`,
    email: `sync.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
    portfolios: [{ portfolioId: pid, portfolioType: "agent" }],
    domains: [
      {
        domain,
        type: "byod",
        status,
        dnsConfigured: status === "active",
        portfolioId: pid,
        dnsRecords,
      },
    ],
  });
  return { user, portfolioId: pid };
}

function restoreEnv() {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

describe("BYOD verify route sync", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    cloudflareService.verifyDomain.mockResolvedValue({ verified: true });
    vercelService.verifyDomain.mockResolvedValue({ verified: true });
    process.env[SYNC_FLAG] = "true";
    process.env[HARDENING_FLAG] = "true";
    process.env[PROVIDER_ENV] = "vercel";
    delete process.env[CANONICAL_FLAG];
  });

  afterEach(async () => {
    await DomainRoute.deleteMany({});
    await User.deleteMany({});
    restoreEnv();
  });

  it("rename then verify enables route only when activationPendingVerification is set", async () => {
    const portfolioId = new mongoose.Types.ObjectId();
    const { user } = await createUserWithDomain({
      domain: "old-name.example.test",
      portfolioId,
    });

    const route = await DomainRoute.create({
      domain: "old-name.example.test",
      userId: user._id,
      portfolioId,
      isActive: true,
      createdBy: user._id,
      updatedBy: user._id,
    });

    vercelService.verifyDomain.mockResolvedValueOnce({ verified: false });

    const renameRes = await request(patchApp({ _id: user._id, portfolios: user.portfolios }))
      .patch(`/routes/${route._id}`)
      .send({ domain: "new-name.example.test", portfolioId: portfolioId.toString() });

    vercelService.verifyDomain.mockResolvedValue({ verified: true });

    expect(renameRes.status).toBe(200);
    expect(renameRes.body.activationPendingVerification).toBeUndefined();

    const storedRoute = await DomainRoute.findById(route._id).lean();
    expect(storedRoute.isActive).toBe(false);
    expect(storedRoute.activationPendingVerification).toBe(true);

    await User.updateOne(
      { _id: user._id, "domains.domain": "new-name.example.test" },
      { $set: { "domains.$.status": "pending", "domains.$.dnsConfigured": false } }
    );

    const res = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "new-name.example.test" } },
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const afterRoute = await DomainRoute.findById(route._id).lean();
    expect(afterRoute.isActive).toBe(true);
    expect(afterRoute.activationPendingVerification).toBeUndefined();
  });

  it("verifyDNS does not enable route without pending marker", async () => {
    const { user, portfolioId } = await createUserWithDomain({
      domain: "no-marker.example.test",
    });

    await DomainRoute.create({
      domain: "no-marker.example.test",
      userId: user._id,
      portfolioId,
      isActive: false,
      createdBy: user._id,
      updatedBy: user._id,
    });

    const res = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "no-marker.example.test" } },
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const route = await DomainRoute.findOne({ domain: "no-marker.example.test" }).lean();
    expect(route.isActive).toBe(false);
  });

  it("verifyDNS does not enable another user's DomainRoute", async () => {
    const otherId = new mongoose.Types.ObjectId();
    const portfolioId = new mongoose.Types.ObjectId();
    const { user } = await createUserWithDomain({
      domain: "other-owner.example.test",
      portfolioId,
    });

    await DomainRoute.create({
      domain: "other-owner.example.test",
      userId: otherId,
      portfolioId,
      isActive: false,
      activationPendingVerification: true,
      createdBy: otherId,
      updatedBy: otherId,
    });

    const res = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "other-owner.example.test" } },
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const route = await DomainRoute.findOne({ domain: "other-owner.example.test" }).lean();
    expect(String(route.userId)).toBe(String(otherId));
    expect(route.isActive).toBe(false);
    expect(route.activationPendingVerification).toBe(true);
  });

  it("verifyDNS does not enable route for another portfolio", async () => {
    const userPortfolio = new mongoose.Types.ObjectId();
    const routePortfolio = new mongoose.Types.ObjectId();
    const { user } = await createUserWithDomain({
      domain: "portfolio-mismatch.example.test",
      portfolioId: userPortfolio,
    });

    await DomainRoute.create({
      domain: "portfolio-mismatch.example.test",
      userId: user._id,
      portfolioId: routePortfolio,
      isActive: false,
      activationPendingVerification: true,
      createdBy: user._id,
      updatedBy: user._id,
    });

    const res = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "portfolio-mismatch.example.test" } },
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const route = await DomainRoute.findOne({ domain: "portfolio-mismatch.example.test" }).lean();
    expect(route.isActive).toBe(false);
    expect(route.activationPendingVerification).toBe(true);
  });

  it("verifyDNS does not re-enable explicitly deactivated routes", async () => {
    const { user, portfolioId } = await createUserWithDomain({
      domain: "explicit-off.example.test",
    });

    await DomainRoute.create({
      domain: "explicit-off.example.test",
      userId: user._id,
      portfolioId,
      isActive: false,
      createdBy: user._id,
      updatedBy: user._id,
    });

    const res = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "explicit-off.example.test" } },
      res
    );

    expect(res.status).toHaveBeenCalledWith(200);
    const route = await DomainRoute.findOne({ domain: "explicit-off.example.test" }).lean();
    expect(route.isActive).toBe(false);
    expect(route.activationPendingVerification).toBeUndefined();
  });

  it("returns 409 for suspended or expired domains before provider verify", async () => {
    for (const status of ["suspended", "expired"]) {
      const { user } = await createUserWithDomain({
        domain: `${status}.example.test`,
        status,
      });
      const res = mockRes();
      await domainService.verifyDNS(
        { user: { _id: user._id }, params: { domain: `${status}.example.test` } },
        res
      );
      expect(res.status).toHaveBeenCalledWith(409);
      expect(vercelService.verifyDomain).not.toHaveBeenCalled();
      jest.clearAllMocks();
    }
  });

  it("failed verify does not disable active routes", async () => {
    vercelService.verifyDomain.mockResolvedValue({
      verified: false,
      verification: { type: "TXT", name: "_vercel", value: "x" },
    });

    const { user, portfolioId } = await createUserWithDomain({
      domain: "fail-keep-active.example.test",
    });

    await DomainRoute.create({
      domain: "fail-keep-active.example.test",
      userId: user._id,
      portfolioId,
      isActive: true,
      createdBy: user._id,
      updatedBy: user._id,
    });

    const res = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "fail-keep-active.example.test" } },
      res
    );

    expect(res.status).toHaveBeenCalledWith(400);
    const route = await DomainRoute.findOne({ domain: "fail-keep-active.example.test" }).lean();
    expect(route.isActive).toBe(true);
  });

  it("merges pending Cloudflare TXT records and preserves CNAME rows", async () => {
    process.env[PROVIDER_ENV] = "cloudflare";
    cloudflareService.verifyDomain.mockResolvedValue({
      verified: false,
      status: "pending",
      verification: [{ type: "TXT", name: "_cf", value: "pending-token" }],
      records: [{ type: "TXT", host: "_cf", value: "pending-token" }],
    });

    const cname = {
      type: "CNAME",
      host: "www.pending.example.test",
      value: "customers.findvirtual.me",
    };
    const { user } = await createUserWithDomain({
      domain: "pending.example.test",
      dnsRecords: [cname],
    });

    const res = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "pending.example.test" } },
      res
    );

    expect(res.status).toHaveBeenCalledWith(202);
    const body = res.json.mock.calls[0][0];
    expect(body.records).toEqual(
      expect.arrayContaining([
        cname,
        { type: "TXT", host: "_cf", value: "pending-token" },
      ])
    );

    const refreshed = await User.findById(user._id).lean();
    const stored = refreshed.domains.find((d) => d.domain === "pending.example.test");
    expect(stored.dnsRecords).toEqual(body.records);
  });

  it("retries safely after user update failure once route was enabled", async () => {
    const { user, portfolioId } = await createUserWithDomain({
      domain: "retry-safe.example.test",
    });

    await DomainRoute.create({
      domain: "retry-safe.example.test",
      userId: user._id,
      portfolioId,
      isActive: false,
      activationPendingVerification: true,
      createdBy: user._id,
      updatedBy: user._id,
    });

    const updateSpy = jest.spyOn(User, "updateOne").mockRejectedValueOnce(new Error("transient"));

    const failRes = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "retry-safe.example.test" } },
      failRes
    );
    expect(failRes.status).toHaveBeenCalledWith(500);

    updateSpy.mockRestore();

    const midRoute = await DomainRoute.findOne({ domain: "retry-safe.example.test" }).lean();
    expect(midRoute.isActive).toBe(true);
    expect(midRoute.activationPendingVerification).toBeUndefined();

    const okRes = mockRes();
    await domainService.verifyDNS(
      { user: { _id: user._id }, params: { domain: "retry-safe.example.test" } },
      okRes
    );
    expect(okRes.status).toHaveBeenCalledWith(200);

    const stored = await User.findById(user._id).lean();
    const domainRow = stored.domains.find((d) => d.domain === "retry-safe.example.test");
    expect(domainRow.status).toBe("active");
    expect(domainRow.dnsConfigured).toBe(true);
  });

  it("strips activationPendingVerification from list API responses", async () => {
    const { user, portfolioId } = await createUserWithDomain({
      domain: "strip-field.example.test",
    });
    await DomainRoute.create({
      domain: "strip-field.example.test",
      userId: user._id,
      portfolioId,
      isActive: false,
      activationPendingVerification: true,
      createdBy: user._id,
      updatedBy: user._id,
    });

    const listRes = await request(patchApp({ _id: user._id })).get("/routes");
    expect(listRes.status).toBe(200);
    expect(listRes.body[0].activationPendingVerification).toBeUndefined();
  });

  describe.each([
    ["canonical off", false],
    ["canonical on", true],
  ])("%s", (_label, canonicalOn) => {
    beforeEach(() => {
      if (canonicalOn) process.env[CANONICAL_FLAG] = "true";
      else delete process.env[CANONICAL_FLAG];
    });

    it("activates pending route after successful verify", async () => {
      const requestedDomain = canonicalOn ? "www.canonical.example.test" : "canonical.example.test";
      const storedDomain = canonicalOn ? "canonical.example.test" : "canonical.example.test";
      const { user, portfolioId } = await createUserWithDomain({
        domain: storedDomain,
      });

      await DomainRoute.create({
        domain: storedDomain,
        userId: user._id,
        portfolioId,
        isActive: false,
        activationPendingVerification: true,
        createdBy: user._id,
        updatedBy: user._id,
      });

      const res = mockRes();
      await domainService.verifyDNS(
        { user: { _id: user._id }, params: { domain: requestedDomain } },
        res
      );

      expect(res.status).toHaveBeenCalledWith(200);
      const route = await DomainRoute.findOne({ domain: storedDomain }).lean();
      expect(route.isActive).toBe(true);
    });
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("parity when flag %s", (_label, value) => {
    beforeEach(() => {
      if (value === undefined) delete process.env[SYNC_FLAG];
      else process.env[SYNC_FLAG] = value;
    });

    it("verifyDNS does not flip DomainRoute isActive", async () => {
      const { user, portfolioId } = await createUserWithDomain({
        domain: "parity-off.example.test",
      });

      await DomainRoute.create({
        domain: "parity-off.example.test",
        userId: user._id,
        portfolioId,
        isActive: false,
        activationPendingVerification: true,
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
      expect(route.activationPendingVerification).toBe(true);
    });

    it("returns 200 on verify success even when domain update matches zero documents", async () => {
      const { user } = await createUserWithDomain({
        domain: "unmatched-update.example.test",
      });
      const updateOneSpy = jest.spyOn(User, "updateOne").mockResolvedValue({ matchedCount: 0 });

      const res = mockRes();
      await domainService.verifyDNS(
        { user: { _id: user._id }, params: { domain: "unmatched-update.example.test" } },
        res
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Domain verified and activated" })
      );
      expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(String) }));

      updateOneSpy.mockRestore();
    });
  });
});