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

const cloudflare = require("../cloudflare.service");
const DomainRoute = require("../DomainRouter/DomainRouter.model");
const domainService = require("../domain.service");
const { updateDomainRoute } = require("../DomainRouter/DomainRouter.controller");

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

describe("BYOD attach flag-off parity with main", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    process.env.DOMAIN_PROVIDER = "cloudflare";
    DomainRoute.findOne = jest.fn().mockResolvedValue(null);
    DomainRoute.create = jest.fn().mockImplementation((doc) =>
      Promise.resolve({ ...doc, _id: new mongoose.Types.ObjectId() })
    );
  });

  afterAll(() => {
    if (savedByod === undefined) delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    else process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = savedByod;
  });

  it("POST /custom with nested one-element portfolioId array returns 403 and does not call provider", async () => {
    const portfolioId = new mongoose.Types.ObjectId();
    const res = await request(app)
      .post("/api/domains/custom")
      .send({
        domain: "nested-array.example.test",
        portfolioId: [[portfolioId]],
        user: {
          _id: "user123",
          portfolios: [{ portfolioId, portfolioType: "agent" }],
        },
      });
    expect(res.status).toBe(403);
    expect(cloudflare.addDomain).not.toHaveBeenCalled();
  });

  it("PATCH domain route with legacy+other portfolioId array returns 403", async () => {
    const legacyId = new mongoose.Types.ObjectId();
    const otherId = new mongoose.Types.ObjectId();
    const routeId = new mongoose.Types.ObjectId();
    const user = {
      _id: new mongoose.Types.ObjectId(),
      portfolios: [{ portfolioId: legacyId, portfolioType: "photographer" }],
    };

    DomainRoute.findById = jest.fn().mockResolvedValue({
      _id: routeId,
      domain: "update-parity.example.test",
      userId: { equals: jest.fn().mockReturnValue(true) },
      save: jest.fn().mockResolvedValue(undefined),
    });

    const res = await request(app)
      .patch(`/api/domains/router/${routeId}`)
      .send({ portfolioId: [legacyId, otherId], user });

    expect(res.status).toBe(403);
    expect(cloudflare.addDomain).not.toHaveBeenCalled();
  });
});