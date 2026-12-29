const mongoose = require("mongoose");
const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const { validateSiteReadiness } = require("../siteTools.service");
const {
  computeDraftReadinessContext,
  visibilityReadinessCheck,
} = require("../draftReadiness");

const snapshot = {
  draftReadiness: process.env.FEATURE_MCP_DRAFT_READINESS_ENABLED,
  siteDrafts: process.env.SITE_DRAFTS_ENABLED,
  readinessTool: process.env.FEATURE_MCP_READINESS_TOOL_ENABLED,
};

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createOwner() {
  const id = nonce();
  return User.create({
    username: `draft_ready_${id}`,
    email: `draft.ready.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

function heroSection() {
  return [{ type: "hero", order: 0, visible: true, data: { practiceName: "Test" } }];
}

describe("MCP draft readiness (W12-2)", () => {
  afterEach(() => {
    if (snapshot.draftReadiness === undefined) delete process.env.FEATURE_MCP_DRAFT_READINESS_ENABLED;
    else process.env.FEATURE_MCP_DRAFT_READINESS_ENABLED = snapshot.draftReadiness;
    if (snapshot.siteDrafts === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = snapshot.siteDrafts;
    if (snapshot.readinessTool === undefined) delete process.env.FEATURE_MCP_READINESS_TOOL_ENABLED;
    else process.env.FEATURE_MCP_READINESS_TOOL_ENABLED = snapshot.readinessTool;
  });

  describe("flag off", () => {
    beforeEach(() => {
      delete process.env.FEATURE_MCP_DRAFT_READINESS_ENABLED;
      process.env.SITE_DRAFTS_ENABLED = "true";
    });

    it("ignores draft slug when evaluating slug_valid", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        template: "agent",
        title: "Draft Only Slug",
        visibility: "private",
        sections: heroSection(),
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug: `draft-only-${nonce()}`,
        visibility: "private",
        sections: heroSection(),
      });

      const result = await validateSiteReadiness({
        userId: owner._id,
        siteId: site._id,
      });
      const slugCheck = result.checks.find((c) => c.id === "slug_valid");
      expect(slugCheck.ok).toBe(false);
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env.FEATURE_MCP_DRAFT_READINESS_ENABLED = "true";
      process.env.SITE_DRAFTS_ENABLED = "true";
    });

    it("passes slug_valid when draft has a valid slug and published row does not", async () => {
      const owner = await createOwner();
      const slug = `draft-slug-${nonce()}`;
      const site = await Portfolio.create({
        owner: owner._id,
        template: "agent",
        title: "Site",
        visibility: "private",
        sections: heroSection(),
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug,
        visibility: "private",
        sections: heroSection(),
      });

      const result = await validateSiteReadiness({
        userId: owner._id,
        siteId: site._id,
      });
      const slugCheck = result.checks.find((c) => c.id === "slug_valid");
      expect(slugCheck.ok).toBe(true);
    });

    it("fails slug_valid when draft clears a previously valid published slug", async () => {
      const owner = await createOwner();
      const slug = `was-valid-${nonce()}`;
      const site = await Portfolio.create({
        owner: owner._id,
        template: "agent",
        title: "Site",
        slug,
        visibility: "public",
        publishedVersionNumber: 1,
        sections: heroSection(),
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug: "",
        visibility: "public",
        sections: heroSection(),
      });

      const result = await validateSiteReadiness({
        userId: owner._id,
        siteId: site._id,
      });
      const slugCheck = result.checks.find((c) => c.id === "slug_valid");
      expect(slugCheck.ok).toBe(false);
    });

    it("reports first publish will make the site public for a new private draft", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        template: "agent",
        slug: `first-pub-${nonce()}`,
        title: "Site",
        visibility: "private",
        sections: heroSection(),
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug: site.slug,
        visibility: "private",
        sections: heroSection(),
      });

      const ctx = computeDraftReadinessContext(
        site.toObject(),
        await PortfolioDraft.findOne({ portfolioId: site._id }).lean()
      );
      expect(ctx.firstPublishWillMakePublic).toBe(true);
      const visibility = visibilityReadinessCheck(ctx);
      expect(visibility.ok).toBe(true);
      expect(visibility.hint).toMatch(/first publish will make/i);
    });

    it("reports private when portfolio row is public but draft is private (aligns with publish)", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        template: "agent",
        slug: `pub-row-${nonce()}`,
        title: "Site",
        visibility: "public",
        sections: heroSection(),
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug: site.slug,
        visibility: "private",
        sections: heroSection(),
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const ctx = computeDraftReadinessContext(site.toObject(), draft);
      expect(ctx.firstPublishWillMakePublic).toBe(false);
      const visibility = visibilityReadinessCheck(ctx);
      expect(visibility.ok).toBe(false);
      expect(visibility.hint).toMatch(/private/i);
      expect(visibility.hint).not.toMatch(/first publish will make/i);

      const result = await validateSiteReadiness({
        userId: owner._id,
        siteId: site._id,
      });
      const visibilityCheck = result.checks.find((c) => c.id === "visibility");
      expect(visibilityCheck.ok).toBe(false);
      expect(visibilityCheck.hint).toMatch(/private/i);
    });

    it("keeps private warning when the owner explicitly chose private", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        template: "agent",
        slug: `owner-private-${nonce()}`,
        title: "Site",
        visibility: "private",
        visibilitySetByOwner: true,
        sections: heroSection(),
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug: site.slug,
        visibility: "private",
        sections: heroSection(),
      });

      const result = await validateSiteReadiness({
        userId: owner._id,
        siteId: site._id,
      });
      const visibility = result.checks.find((c) => c.id === "visibility");
      expect(visibility.ok).toBe(false);
      expect(visibility.hint).toMatch(/private/i);
    });

    it("warns when draft changes a public site to private", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        template: "agent",
        slug: `was-public-${nonce()}`,
        title: "Site",
        visibility: "public",
        publishedVersionNumber: 2,
        sections: heroSection(),
      });
      await PortfolioDraft.create({
        portfolioId: site._id,
        slug: site.slug,
        visibility: "private",
        sections: heroSection(),
      });

      const result = await validateSiteReadiness({
        userId: owner._id,
        siteId: site._id,
      });
      const visibility = result.checks.find((c) => c.id === "visibility");
      expect(visibility.ok).toBe(false);
      expect(visibility.hint).toMatch(/private/i);
    });
  });
});