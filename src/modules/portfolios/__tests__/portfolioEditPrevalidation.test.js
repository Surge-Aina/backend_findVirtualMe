const mongoose = require("mongoose");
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

      await portfolioService.updatePortfolio(site._id, {
        slug: publishedBefore.slug,
        title: "Renamed",
      });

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
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("returns null for unknown section updates without creating a draft or version", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const bogusId = new mongoose.Types.ObjectId();

      const result = await portfolioService.updateSection(site._id, bogusId, { headline: "x" });
      expect(result).toBeNull();
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects a 25th section before creating a draft", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      for (let i = 0; i < 24; i += 1) {
        site.sections.push({
          type: "summary",
          order: i,
          data: { headline: `S${i}` },
          visible: true,
        });
      }
      await site.save();
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);

      await expect(
        portfolioService.addSection(site._id, "summary", { headline: "overflow" })
      ).rejects.toMatchObject({ code: "SECTION_LIMIT_EXCEEDED" });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("stamps MCP draft source ai on successful site settings writes", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);

      await updateSiteSettings({
        ownerId: owner._id,
        siteId: site._id,
        source: "mcp",
        settings: { title: "MCP adjusted title" },
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id });
      expect(draft).toBeTruthy();
      expect(draft.source).toBe("ai");
      expect(draft.title).toBe("MCP adjusted title");
    });

    it("stamps API draft source api on successful site settings writes", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);

      await updateSiteSettings({
        ownerId: owner._id,
        siteId: site._id,
        source: "api",
        settings: { title: "API adjusted title" },
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id });
      expect(draft).toBeTruthy();
      expect(draft.source).toBe("api");
    });

    it("maps MCP validation errors to validation_error responses", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);

      await expect(
        updateSiteSettings({
          ownerId: owner._id,
          siteId: site._id,
          source: "mcp",
          settings: { title: 999 },
        })
      ).rejects.toMatchObject({ status: 400, code: "validation_error" });
    });

    it("includes slug field and RESERVED_SLUG code for reserved MCP slug updates", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);

      await expect(
        updateSiteSettings({
          ownerId: owner._id,
          siteId: site._id,
          source: "mcp",
          settings: { slug: "mcp" },
        })
      ).rejects.toMatchObject({
        status: 400,
        code: "validation_error",
        details: { field: "slug", code: "RESERVED_SLUG" },
      });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("returns 409 conflict when public API settings use a taken slug", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const takenSlug = `taken-${nonce()}`;
      await createPortfolio(owner._id);
      const other = await Portfolio.findOne({ slug: { $ne: site.slug } })
        .sort({ createdAt: -1 })
        .lean();
      await Portfolio.updateOne({ _id: other._id }, { $set: { slug: takenSlug } });

      await expect(
        updateSiteSettings({
          ownerId: owner._id,
          siteId: site._id,
          source: "api",
          settings: { slug: takenSlug },
        })
      ).rejects.toMatchObject({ status: 409, code: "conflict", details: { field: "slug" } });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects portfolio sections with unknown section ids before any draft write", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const section = site.sections.create({ type: "summary", order: 0, data: {}, visible: true });
      site.sections.push(section);
      await site.save();
      const bogusId = new mongoose.Types.ObjectId();

      const draftsBefore = await PortfolioDraft.countDocuments({ portfolioId: site._id });
      const versionsBefore = await PortfolioVersion.countDocuments({ portfolioId: site._id });

      await expect(
        portfolioService.updatePortfolio(site._id, {
          sections: [
            { _id: bogusId, type: "summary", order: 0, data: { headline: "x" }, visible: true },
          ],
        })
      ).rejects.toMatchObject({ code: "INVALID_SECTION_ID" });

      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(draftsBefore);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(versionsBefore);
    });

    it("rejects reorder with unknown section ids before any draft write", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const section = site.sections.create({ type: "summary", order: 0, data: {}, visible: true });
      site.sections.push(section);
      await site.save();
      const unknownId = new mongoose.Types.ObjectId().toString();

      await expect(portfolioService.reorderSections(site._id, [unknownId])).rejects.toMatchObject({
        code: "INVALID_SECTION_ID",
      });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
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
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });
  });

  describe("flag off site tools parity", () => {
    beforeEach(() => {
      process.env[FLAG] = "false";
    });

    it("maps downstream PortfolioValidationError to validation_error like main", async () => {
      const owner = await createOwner();
      const site = await createPortfolio(owner._id);
      const spy = jest.spyOn(portfolioService, "updatePortfolio").mockRejectedValueOnce(
        new portfolioService.PortfolioValidationError("downstream validation failed", {
          code: "SYNTHETIC",
          details: { field: "title" },
        })
      );

      await expect(
        updateSiteSettings({
          ownerId: owner._id,
          siteId: site._id,
          source: "mcp",
          settings: { title: "Ok title" },
        })
      ).rejects.toMatchObject({
        status: 400,
        code: "validation_error",
        message: "downstream validation failed",
        details: { field: "title" },
      });
      spy.mockRestore();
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