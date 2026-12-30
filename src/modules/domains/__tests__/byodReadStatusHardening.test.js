const mongoose = require("mongoose");
const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const DomainRoute = require("../DomainRouter/DomainRouter.model");
const domainService = require("../domain.service");
const { listDomains } = require("../../public-api/domainTools.service");

const FLAG = "FEATURE_BYOD_READ_STATUS_HARDENING_ENABLED";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

async function createOwnerWithDomains(domains) {
  const id = nonce();
  return User.create({
    username: `byod_${id}`,
    email: `byod.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
    domains,
  });
}

describe("BYOD read status hardening", () => {
  let savedFlag;

  beforeEach(() => {
    savedFlag = process.env[FLAG];
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("returns 404 for pending domain and 200 for active sibling", async () => {
      const portfolioId = new mongoose.Types.ObjectId();
      const user = await createOwnerWithDomains([
        {
          domain: "a.example.test",
          status: "active",
          portfolioId,
          industry: "project-manager",
        },
        {
          domain: "b.example.test",
          status: "pending",
          portfolioId,
          industry: "project-manager",
        },
      ]);

      const resActive = mockRes();
      await domainService.lookupPortfolioByDomain(
        { params: { domain: "a.example.test" } },
        resActive
      );
      expect(resActive.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          user: { username: user.username },
        })
      );
      expect(resActive.json.mock.calls[0][0].user.firstName).toBeUndefined();

      const resPending = mockRes();
      await domainService.lookupPortfolioByDomain(
        { params: { domain: "b.example.test" } },
        resPending
      );
      expect(resPending.status).toHaveBeenCalledWith(404);
    });

    it("resolves www and apex to the same active mapping", async () => {
      const portfolioId = new mongoose.Types.ObjectId();
      const user = await createOwnerWithDomains([
        {
          domain: "www.certs.example.test",
          status: "active",
          portfolioId,
        },
      ]);
      user.industry = "handyman";
      await user.save();

      const res = mockRes();
      await domainService.lookupPortfolioByDomain(
        { params: { domain: "certs.example.test" } },
        res
      );
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          portfolioPath: `/portfolios/handyman/${portfolioId}`,
        })
      );
    });

    it("lists route-only enabled domain as pending with configured provider", async () => {
      process.env.DOMAIN_PROVIDER = "cloudflare";
      const owner = await createOwnerWithDomains([]);
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `byod-route-${nonce()}`,
        title: "Site",
        template: "unified",
        visibility: "private",
        sections: [],
      });
      await DomainRoute.create({
        userId: owner._id,
        portfolioId: site._id,
        domain: `route-only-${nonce()}.example.test`,
        isActive: true,
      });

      const { domains } = await listDomains({ ownerId: owner._id });
      const row = domains.find((d) => d.type === "byod");
      expect(row).toMatchObject({ status: "pending", isActive: false, provider: "cloudflare" });
      delete process.env.DOMAIN_PROVIDER;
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

    it("lookup still returns legacy user shape", async () => {
      const portfolioId = new mongoose.Types.ObjectId();
      const user = await createOwnerWithDomains([
        {
          domain: "legacy.example.test",
          status: "active",
          portfolioId,
          industry: "project-manager",
        },
      ]);

      const res = mockRes();
      await domainService.lookupPortfolioByDomain(
        { params: { domain: "legacy.example.test" } },
        res
      );
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          user: expect.objectContaining({
            username: user.username,
            firstName: user.firstName,
          }),
        })
      );
    });
  });
});