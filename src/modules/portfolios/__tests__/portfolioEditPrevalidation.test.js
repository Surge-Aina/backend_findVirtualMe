const User = require("../../../shared/models/User");
const Portfolio = require("../models/Portfolio");
const PortfolioDraft = require("../models/PortfolioDraft");
const PortfolioVersion = require("../models/PortfolioVersion");
const portfolioService = require("../portfolio.service");
const { updateSiteSettings } = require("../../public-api/siteTools.service");

const FLAG = "FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED";
const DRAFTS = "SITE_DRAFTS_ENABLED";
const PRE_EDIT = "FEATURE_MCP_PRE_EDIT_VERSION_ENABLED";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createOwner() {
  const id = nonce();
  return User.create({
    username: `pep_${id}`,
    email: `pep.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

async function createPortfolio(ownerId) {
  const slug = `pep-site-${nonce()}`;
  return Portfolio.create({
    owner: ownerId,
    slug,
    title: "Original title",
    template: "unified",
    visibility: "public",
    socialLinks: { website: "https://example.test" },
    sections: [],
  });
}

describe("portfolio edit prevalidation", () => {
  let savedFlag;
  let savedDrafts;
  let savedPreEdit;

  beforeEach(() => {
    savedFlag = process.env[FLAG];
    savedDrafts = process.env[DRAFTS];
    savedPreEdit = process.env[PRE_EDIT];
    process.env[DRAFTS] = "true";
    delete process.env[PRE_EDIT];
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
    if (savedDrafts === undefined) delete process.env[DRAFTS];
    else process.env[DRAFTS] = savedDrafts;
    if (savedPreEdit === undefined) delete process.env[PRE_EDIT];
    else process.env[PRE_EDIT] = savedPreEdit;
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("rejects non-string title before creating a draft", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);

      await expect(
        updateSiteSettings({
          ownerId: owner._id,
          siteId: site._id,
          source: "mcp",
          settings: { title: 123 },
        })
      ).rejects.toMatchObject({ status: 400 });

      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("accepts bare-domain website while preserving stored link shape on unrelated save", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      site.socialLinks = { website: "legacy.example.test" };
      await site.save();

      await portfolioService.updatePortfolio(site._id, {
        title: "Original title",
        socialLinks: { website: "legacy.example.test", linkedin: "linkedin.com/in/synthetic" },
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id });
      expect(draft.socialLinks.website).toBe("legacy.example.test");
      expect(draft.socialLinks.linkedin).toBe("linkedin.com/in/synthetic");
    });

    it("preserves unchanged legacy slugs that are not public-slug shaped", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      site.slug = "Legacy_Slug-Old";
      await site.save();
      const publishedBefore = await Portfolio.findById(site._id).select("slug").lean();

      await portfolioService.updatePortfolio(site._id, { title: "Renamed" });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id });
      expect(draft.title).toBe("Renamed");
      expect(draft.slug).toBe(publishedBefore.slug);
    });

    it("allows changing a legacy slug to a valid public slug", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      site.slug = "Legacy_Slug-Old";
      await site.save();
      const nextSlug = `renamed-${nonce()}`;

      await portfolioService.updatePortfolio(site._id, { slug: nextSlug });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id });
      expect(draft.slug).toBe(nextSlug);
    });

    it("rejects non-string section ids in reorder before creating a draft", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const section = site.sections.create({ type: "summary", order: 0, data: {}, visible: true });
      site.sections.push(section);
      await site.save();

      await expect(portfolioService.reorderSections(site._id, [section._id])).rejects.toMatchObject({
        code: "INVALID_SECTION_ORDER",
      });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects invalid section reorder with INVALID_SECTION_ORDER", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const section = site.sections.create({ type: "summary", order: 0, data: {}, visible: true });
      site.sections.push(section);
      await site.save();
      const sid = String(section._id);

      await expect(portfolioService.reorderSections(site._id, [sid, sid])).rejects.toMatchObject({
        code: "INVALID_SECTION_ORDER",
      });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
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

    it("allows partial section reorder like main", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const section = site.sections.create({ type: "summary", order: 0, data: {}, visible: true });
      site.sections.push(section);
      await site.save();
      const sid = String(section._id);

      await expect(portfolioService.reorderSections(site._id, [sid])).resolves.toBeTruthy();
    });
  });
});