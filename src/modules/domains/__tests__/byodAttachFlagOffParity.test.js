/**
 * Flag-off behavior must match origin/main portfolio lookup (no ownedPortfolioMeta path).
 * Expected status codes below were derived from main's logic in a local node script
 * (user.portfolios.find with portfolioId.toString() for PATCH; getPortfolioMeta after
 * a single portfolioId[0] unwrap for POST /custom).
 */
const mongoose = require("mongoose");
const request = require("supertest");
const express = require("express");

jest.mock("../cloudflare.service", () => ({
  name: "cloudflare",
  addDomain: jest.fn().mockResolvedValue({
    verified: false,
    dnsRecords: [],
    apexGuidance: null,
  }),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../vercel.service", () => ({
  addDomain: jest.fn().mockResolvedValue({ verified: true }),
  verifyDomain: jest.fn().mockResolvedValue({ verified: true }),
  removeDomain: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../domain.service", () => {
  const actual = jest.requireActual("../domain.service");
  return {
    ...actual,
    addDomainToUser: jest.fn().mockResolvedValue(undefined),
  };
});

const cloudflare = require("../cloudflare.service");
const DomainRoute = require("../DomainRouter/DomainRouter.model");
const domainService = require("../domain.service");
const User = require("../../../shared/models/User");
const { updateDomainRoute } = require("../DomainRouter/DomainRouter.controller");
const { addDomainToUser } = require("../domain.service");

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
app.patch("/api/domains/router/:id", updateDomainRoute);

const savedByod = process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;

// Hard-coded from main (c4b7f386) portfolio matching behavior.
const MAIN_FLAG_OFF_EXPECTATIONS = {
  update: {
    plainLegacyId: 200,
    oneElementLegacyArray: 200,
    nestedOneElementArray: 200,
    legacyPlusOtherId: 403,
    objectIdInstance: 200,
  },
  add: {
    plainLegacyId: 200,
    oneElementLegacyArray: 200,
    nestedOneElementArray: 403,
    legacyPlusOtherId: 200,
    objectIdInstance: 200,
  },
};

function buildUser(legacyId) {
  return {
    _id: new mongoose.Types.ObjectId(),
    portfolios: [{ portfolioId: legacyId, portfolioType: "photographer" }],
  };
}

function mockUpdateRoute(routeId, user) {
  const savedRoute = {
    _id: routeId,
    domain: "parity-update.example.test",
    portfolioId: null,
    userId: { equals: jest.fn().mockReturnValue(true) },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    save: jest.fn().mockImplementation(function save() {
      return Promise.resolve(this);
    }),
  };
  DomainRoute.findById = jest.fn().mockResolvedValue(savedRoute);
  User.findById = jest.fn().mockReturnValue({
    select: jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue({ domains: [] }),
    }),
  });
  return savedRoute;
}

describe("BYOD attach flag-off parity with main", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    process.env.DOMAIN_PROVIDER = "cloudflare";
    DomainRoute.findOne = jest.fn().mockResolvedValue(null);
    DomainRoute.create = jest.fn().mockImplementation((doc) =>
      Promise.resolve({ ...doc, _id: new mongoose.Types.ObjectId() })
    );
    DomainRoute.deleteOne = jest.fn().mockResolvedValue(undefined);
  });

  afterAll(() => {
    if (savedByod === undefined) delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    else process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = savedByod;
  });

  describe.each([
    ["plainLegacyId", (legacyId) => legacyId],
    ["oneElementLegacyArray", (legacyId) => [legacyId]],
    ["nestedOneElementArray", (legacyId) => [[legacyId]]],
    ["legacyPlusOtherId", (legacyId) => [legacyId, new mongoose.Types.ObjectId()]],
    ["objectIdInstance", (legacyId) => new mongoose.Types.ObjectId(String(legacyId))],
  ])("PATCH portfolioId shape %s", (caseKey, portfolioIdFor) => {
    it(`returns main-expected ${MAIN_FLAG_OFF_EXPECTATIONS.update[caseKey]}`, async () => {
      const legacyId = new mongoose.Types.ObjectId();
      const user = buildUser(legacyId);
      const routeId = new mongoose.Types.ObjectId();
      mockUpdateRoute(routeId, user);

      const res = await request(app)
        .patch(`/api/domains/router/${routeId}`)
        .send({ portfolioId: portfolioIdFor(legacyId), user });

      expect(res.status).toBe(MAIN_FLAG_OFF_EXPECTATIONS.update[caseKey]);
      if (res.status === 200) {
        expect(addDomainToUser).toHaveBeenCalled();
      }
    });
  });

  describe.each([
    ["plainLegacyId", (legacyId) => legacyId, "plain.example.test"],
    ["oneElementLegacyArray", (legacyId) => [legacyId], "one-elem.example.test"],
    ["nestedOneElementArray", (legacyId) => [[legacyId]], "nested.example.test"],
    [
      "legacyPlusOtherId",
      (legacyId) => [legacyId, new mongoose.Types.ObjectId()],
      "legacy-other.example.test",
    ],
    ["objectIdInstance", (legacyId) => new mongoose.Types.ObjectId(String(legacyId)), "oid.example.test"],
  ])("POST /custom portfolioId shape %s", (caseKey, portfolioIdFor, domainHost) => {
    it(`returns main-expected ${MAIN_FLAG_OFF_EXPECTATIONS.add[caseKey]}`, async () => {
      const legacyId = new mongoose.Types.ObjectId();
      const user = buildUser(legacyId);
      const expectProvider = MAIN_FLAG_OFF_EXPECTATIONS.add[caseKey] === 200;

      const res = await request(app)
        .post("/api/domains/custom")
        .send({
          domain: domainHost,
          portfolioId: portfolioIdFor(legacyId),
          user,
        });

      expect(res.status).toBe(MAIN_FLAG_OFF_EXPECTATIONS.add[caseKey]);
      if (expectProvider) {
        expect(cloudflare.addDomain).toHaveBeenCalled();
      } else {
        expect(cloudflare.addDomain).not.toHaveBeenCalled();
      }
    });
  });
});