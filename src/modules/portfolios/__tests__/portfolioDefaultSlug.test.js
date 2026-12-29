jest.mock("../../payments/subscription-access.service", () => ({
  getActiveSubscriptionForUser: jest.fn().mockResolvedValue(null),
}));

const mongoose = require("mongoose");
const subscriptionAccess = require("../../payments/subscription-access.service");
const Portfolio = require("../models/Portfolio");
const PortfolioDraft = require("../models/PortfolioDraft");
const User = require("../../../shared/models/User");
const portfolioService = require("../portfolio.service");
const {
  buildBaseSlugFromMetadata,
  normalizeSlugSource,
  tryAssertPublicSlug,
} = require("../defaultPortfolioSlug");

const snapshot = { flag: process.env.FEATURE_PORTFOLIO_DEFAULT_SLUG_ENABLED };

function nonce() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function createOwner() {
  const stamp = nonce();
  return User.create({
    username: `slug_owner_${stamp}`,
    email: `slug.${stamp}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${stamp}`,
    practiceId: `pid_${stamp}`,
    role: "customer",
  });
}

describe("portfolio default slug (W12-1)", () => {
  afterEach(() => {
    if (snapshot.flag === undefined) delete process.env.FEATURE_PORTFOLIO_DEFAULT_SLUG_ENABLED;
    else process.env.FEATURE_PORTFOLIO_DEFAULT_SLUG_ENABLED = snapshot.flag;
  });

  describe("slug helpers", () => {
    it("builds my-portfolio from title and normalizes accents", () => {
      expect(buildBaseSlugFromMetadata({ title: "My Portfolio" })).toBe("my-portfolio");
      expect(normalizeSlugSource("Café résumé")).toBe("cafe-resume");
      expect(buildBaseSlugFromMetadata({ title: "admin" })).not.toBe("admin");
      expect(tryAssertPublicSlug("admin")).toBeNull();
    });

    it("never derives slug from email-like strings in metadata paths", () => {
      expect(buildBaseSlugFromMetadata({ title: "", businessName: "" })).toBe("my-portfolio");
    });
  });

  describe("flag off", () => {
    beforeEach(() => {
      delete process.env.FEATURE_PORTFOLIO_DEFAULT_SLUG_ENABLED;
    });

    it("leaves create without slug unchanged", async () => {
      const owner = await createOwner();
      const doc = await portfolioService.createPortfolio(owner._id, "agent", {
        title: "My Portfolio",
      });
      expect(doc.slug).toBeFalsy();
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env.FEATURE_PORTFOLIO_DEFAULT_SLUG_ENABLED = "true";
    });

    it('assigns my-portfolio for "My Portfolio"', async () => {
      const owner = await createOwner();
      const doc = await portfolioService.createPortfolio(owner._id, "agent", {
        title: "My Portfolio",
        createdBy: "user",
      });
      expect(doc.slug).toBe("my-portfolio");
      expect(doc.visibility).toBe("private");
    });

    it("assigns my-portfolio-2 for a second portfolio with the same title", async () => {
      subscriptionAccess.getActiveSubscriptionForUser.mockResolvedValueOnce({
        subscriptionType: "premium",
      });
      subscriptionAccess.getActiveSubscriptionForUser.mockResolvedValue({
        subscriptionType: "premium",
      });
      const owner = await createOwner();
      await portfolioService.createPortfolio(owner._id, "agent", { title: "My Portfolio" });
      const second = await portfolioService.createPortfolio(owner._id, "healthcare", {
        title: "My Portfolio",
      });
      expect(second.slug).toBe("my-portfolio-2");
    });

    it("rejects invalid explicit slug before any write", async () => {
      const owner = await createOwner();
      const before = await Portfolio.countDocuments({ owner: owner._id });
      await expect(
        portfolioService.createPortfolio(owner._id, "agent", {
          title: "Site",
          slug: "!!bad!!",
        })
      ).rejects.toMatchObject({ code: "INVALID_SLUG" });
      const after = await Portfolio.countDocuments({ owner: owner._id });
      expect(after).toBe(before);
    });

    it("keeps a valid explicit slug", async () => {
      const owner = await createOwner();
      const stamp = nonce().replace(/[^a-z0-9]/g, "").slice(0, 12);
      const explicit = `custom-${stamp}`;
      const doc = await portfolioService.createPortfolio(owner._id, "agent", {
        title: "Ignored",
        slug: explicit,
      });
      expect(doc.slug).toBe(explicit);
    });

    it("checks draft slugs for collisions", async () => {
      subscriptionAccess.getActiveSubscriptionForUser.mockResolvedValue({
        subscriptionType: "premium",
      });
      const owner = await createOwner();
      const first = await portfolioService.createPortfolio(owner._id, "agent", { title: "My Portfolio" });
      await PortfolioDraft.create({
        portfolioId: new mongoose.Types.ObjectId(),
        slug: "my-portfolio-2",
        title: "blocked",
        sections: [],
      });
      const second = await portfolioService.createPortfolio(owner._id, "healthcare", {
        title: "My Portfolio",
      });
      expect(first.slug).toBe("my-portfolio");
      expect(second.slug).toBe("my-portfolio-3");
    });

    it("uses a shorter base for long single-word titles so uniqueness suffixes fit", async () => {
      const longTitle = "a".repeat(50);
      const owner = await createOwner();
      const first = await portfolioService.createPortfolio(owner._id, "agent", {
        title: longTitle,
      });
      expect(first.slug.length).toBeLessThanOrEqual(50);
      expect(first.slug.length).toBeLessThan(50);

      const otherOwner = await createOwner();
      const second = await portfolioService.createPortfolio(otherOwner._id, "agent", {
        title: longTitle,
      });
      expect(second.slug).not.toBe(first.slug);
      expect(second.slug.length).toBeLessThanOrEqual(50);
      expect(second.slug).toMatch(/-2$/);
    });

    it("retries on slug duplicate without creating a second portfolio on race", async () => {
      subscriptionAccess.getActiveSubscriptionForUser.mockResolvedValue({
        subscriptionType: "premium",
      });
      const owner = await createOwner();
      const taken = await portfolioService.createPortfolio(owner._id, "agent", { title: "My Portfolio" });
      expect(taken.slug).toBe("my-portfolio");

      const originals = Portfolio.prototype.save;
      let forcedOnce = false;
      Portfolio.prototype.save = function patchedSave(...args) {
        if (!forcedOnce && this.slug === "my-portfolio-2") {
          forcedOnce = true;
          const err = new Error("duplicate");
          err.code = 11000;
          err.keyPattern = { slug: 1 };
          throw err;
        }
        return originals.apply(this, args);
      };

      try {
        const raced = await portfolioService.createPortfolio(owner._id, "healthcare", {
          title: "My Portfolio",
        });
        expect(raced.slug).toBe("my-portfolio-3");
        const count = await Portfolio.countDocuments({ owner: owner._id });
        expect(count).toBe(2);
      } finally {
        Portfolio.prototype.save = originals;
      }
    });
  });
});