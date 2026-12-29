const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

const FLAG = "FEATURE_PUBLIC_PORTFOLIO_PRIVACY_ENABLED";
const OWNER_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439011");
const PUBLIC_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439022");
const SECTION_VISIBLE = new mongoose.Types.ObjectId("507f1f77bcf86cd799439033");
const SECTION_HIDDEN = new mongoose.Types.ObjectId("507f1f77bcf86cd799439044");

const samplePortfolio = {
  _id: PUBLIC_ID,
  owner: OWNER_ID,
  account: new mongoose.Types.ObjectId("507f1f77bcf86cd799439055"),
  template: "agent",
  visibility: "public",
  title: "Public demo",
  generationModel: "gpt-secret",
  generationPromptHash: "hash-secret",
  visibilitySetByOwner: true,
  __v: 2,
  themeTokens: { accent: "#112233" },
  pageBannerDefaults: {
    headline: "Welcome",
    ownerSecret: "banner-internal",
    nested: { _credential: "creds" },
  },
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-02T00:00:00.000Z"),
  sections: [
    {
      _id: SECTION_VISIBLE,
      type: "contact",
      order: 0,
      visible: true,
      data: {
        email: "hello@example.test",
        ownerNote: "internal",
        _internalToken: "tok",
      },
    },
    {
      _id: SECTION_HIDDEN,
      type: "services",
      order: 1,
      visible: false,
      data: { headline: "Hidden block" },
    },
    {
      type: "testimonials",
      order: 2,
      visible: true,
      data: {
        items: [
          { name: "Ok", quote: "Yes", isApproved: true, email: "ok@example.test" },
          { name: "No", quote: "Nope", approved: false, email: "no@example.test" },
        ],
      },
    },
  ],
};

function mockFindChain(rows) {
  const chain = {
    sort: jest.fn(() => chain),
    limit: jest.fn((n) => {
      chain._cap = n;
      return chain;
    }),
    lean: jest.fn(async () => {
      let out = [...rows];
      if (typeof chain._cap === "number") out = out.slice(0, chain._cap);
      return out;
    }),
  };
  return chain;
}

jest.mock("../models/Portfolio", () => ({
  find: jest.fn(() => mockFindChain([])),
}));

const Portfolio = require("../models/Portfolio");
const portfolioRoutes = require("../portfolio.routes");
const publicPortfoliosRoutes = require("../publicPortfolios/publicPortfolios.routes");
const {
  redactPublicPortfolioDocument,
  publicPortfolioListIpLimit,
} = require("../publicPortfolioPrivacy");
const portfolioService = require("../portfolio.service");

const app = express();
app.use(express.json());
app.use("/api/portfolios", portfolioRoutes);
app.use("/api/portfolios/public", publicPortfoliosRoutes);

describe("publicPortfolioPrivacy", () => {
  beforeEach(() => {
    delete process.env[FLAG];
    jest.clearAllMocks();
    Portfolio.find.mockImplementation(() => mockFindChain([samplePortfolio]));
  });

  afterEach(async () => {
    if (publicPortfolioListIpLimit.reset) {
      await publicPortfolioListIpLimit.reset();
    }
  });

  describe("presenter", () => {
    it("flag off: matches legacy testimonial redaction only", () => {
      const out = redactPublicPortfolioDocument({ ...samplePortfolio });
      expect(out.sections).toHaveLength(3);
      expect(out.generationModel).toBe("gpt-secret");
      expect(out.account).toBeDefined();
      expect(out.sections[2].data.items).toHaveLength(1);
      expect(JSON.stringify(out.sections[2].data)).not.toContain("ok@example.test");
    });

    it("flag on: drops hidden sections, scrubs data, strips internal fields, keeps owner and themeTokens", () => {
      process.env[FLAG] = "true";
      const out = redactPublicPortfolioDocument({ ...samplePortfolio });
      expect(out.owner).toEqual(OWNER_ID);
      expect(out.themeTokens).toEqual({ accent: "#112233" });
      expect(out.createdAt).toEqual(samplePortfolio.createdAt);
      expect(out.updatedAt).toEqual(samplePortfolio.updatedAt);
      expect(out.account).toBeUndefined();
      expect(out.generationModel).toBeUndefined();
      expect(out.generationPromptHash).toBeUndefined();
      expect(out.visibilitySetByOwner).toBeUndefined();
      expect(out.__v).toBeUndefined();
      expect(out.sections).toHaveLength(2);
      expect(out.sections.some((s) => String(s._id) === String(SECTION_HIDDEN))).toBe(false);
      expect(out.sections[0].data.ownerNote).toBeUndefined();
      expect(out.sections[0].data._internalToken).toBeUndefined();
      expect(out.sections[0].data.email).toBe("hello@example.test");
      expect(out.sections[1].data.items).toHaveLength(1);
      expect(out.pageBannerDefaults.headline).toBe("Welcome");
      expect(out.pageBannerDefaults.ownerSecret).toBeUndefined();
      expect(out.pageBannerDefaults.nested._credential).toBeUndefined();
    });
  });

  describe("presentPortfolioToViewer", () => {
    it("flag on: owner sees full portfolio; anonymous sees redacted copy", () => {
      process.env[FLAG] = "true";
      const ownerId = String(OWNER_ID);
      const ownerView = portfolioService.presentPortfolioToViewer(
        { ...samplePortfolio },
        ownerId,
        { isAdmin: false }
      );
      expect(ownerView.sections).toHaveLength(3);
      expect(ownerView.generationModel).toBe("gpt-secret");

      const anonView = portfolioService.presentPortfolioToViewer(
        { ...samplePortfolio },
        null,
        { isAdmin: false }
      );
      expect(anonView.sections).toHaveLength(2);
      expect(anonView.generationModel).toBeUndefined();
    });
  });

  describe("public list routes", () => {
    it("flag off: invalid template query is not rejected", async () => {
      const res = await request(app).get("/api/portfolios/public").query({ template: { evil: "1" } });
      expect(res.status).toBe(200);
    });

    it("flag on: invalid template query returns 400 without echoing input", async () => {
      process.env[FLAG] = "true";
      const res = await request(app).get("/api/portfolios/public").query({ "template[evil]": "1" });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain("evil");
    });

    it("flag on: rejects unknown template string with 400", async () => {
      process.env[FLAG] = "true";
      const res = await request(app).get("/api/portfolios/public").query({ template: "not-a-real-template" });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain("not-a-real-template");
    });

    it("flag on: list is capped at 100 recent portfolios", async () => {
      process.env[FLAG] = "true";
      const many = Array.from({ length: 150 }, (_e, i) => ({
        ...samplePortfolio,
        _id: new mongoose.Types.ObjectId(),
        title: `p-${i}`,
      }));
      Portfolio.find.mockImplementation(() => mockFindChain(many));
      const res = await request(app).get("/api/portfolios/public");
      expect(res.status).toBe(200);
      const chain = Portfolio.find.mock.results[0].value;
      expect(chain.limit).toHaveBeenCalledWith(100);
      expect(res.body.portfolios).toHaveLength(100);
    });

    it("flag on: rate limits public list routes per IP", async () => {
      process.env[FLAG] = "true";
      for (let i = 0; i < 60; i += 1) {
        const ok = await request(app).get("/api/portfolios/public");
        expect(ok.status).toBe(200);
      }
      const blocked = await request(app).get("/api/portfolios/public");
      expect(blocked.status).toBe(429);

      await publicPortfolioListIpLimit.reset();

      const legacyOk = await request(app).get("/api/portfolios/public/list");
      expect(legacyOk.status).toBe(200);
    });

    it("flag off: public list rate limit is bypassed", async () => {
      for (let i = 0; i < 65; i += 1) {
        const res = await request(app).get("/api/portfolios/public/list");
        expect(res.status).toBe(200);
      }
    });
  });
});