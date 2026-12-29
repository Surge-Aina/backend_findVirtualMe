const mongoose = require("mongoose");
const Portfolio = require("../models/Portfolio");
const PortfolioDraft = require("../models/PortfolioDraft");
const PortfolioVersion = require("../models/PortfolioVersion");
const portfolioDraftService = require("../portfolioDraft.service");
const siteTools = require("../../public-api/siteTools.service");

const OWNER_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439011");
const SECTION_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439021");

const flagSnapshot = process.env.FEATURE_VERSION_RESTORE_STABILITY_ENABLED;
const draftsSnapshot = process.env.SITE_DRAFTS_ENABLED;

async function createPortfolioWithSection() {
  return Portfolio.create({
    owner: OWNER_ID,
    template: "agent",
    title: "Restore Test",
    visibility: "private",
    slug: `restore-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sections: [
      {
        _id: SECTION_ID,
        type: "summary",
        order: 0,
        visible: true,
        data: { name: "Original Name" },
      },
    ],
  });
}

describe("version restore stability", () => {
  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env.FEATURE_VERSION_RESTORE_STABILITY_ENABLED;
    else process.env.FEATURE_VERSION_RESTORE_STABILITY_ENABLED = flagSnapshot;
    if (draftsSnapshot === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = draftsSnapshot;
  });

  describe("FEATURE_VERSION_RESTORE_STABILITY_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_VERSION_RESTORE_STABILITY_ENABLED;
      process.env.SITE_DRAFTS_ENABLED = "true";
    });

    it("assigns new section ids on revert (legacy behaviour)", async () => {
      const portfolio = await createPortfolioWithSection();
      await portfolioDraftService.ensureDraft(portfolio._id);
      const draft = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      draft.title = "Draft v1";
      await draft.save();
      await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);

      const draft2 = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      draft2.sections[0].data = { name: "Mutated" };
      await draft2.save();
      await portfolioDraftService.recordWriteVersion(portfolio._id, OWNER_ID, { source: "owner" });

      const beforeRevert = await siteTools.listSiteSections({
        ownerId: OWNER_ID,
        siteId: portfolio._id,
      });

      await portfolioDraftService.revertVersionToDraft(portfolio._id, 1);

      const afterRevert = await siteTools.listSiteSections({
        ownerId: OWNER_ID,
        siteId: portfolio._id,
      });

      expect(afterRevert.sections[0].id).not.toBe(String(SECTION_ID));
      expect(afterRevert.sections[0].id).not.toBe(beforeRevert.sections[0].id);
    });
  });

  describe("FEATURE_VERSION_RESTORE_STABILITY_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_VERSION_RESTORE_STABILITY_ENABLED = "true";
      process.env.SITE_DRAFTS_ENABLED = "true";
    });

    it("restores section ids from sectionRef after revert and draft section updates work", async () => {
      const portfolio = await createPortfolioWithSection();
      await portfolioDraftService.ensureDraft(portfolio._id);
      const draft = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      draft.title = "Draft v1";
      await draft.save();
      await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);

      const mutated = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      mutated.sections[0].data = { name: "Mutated" };
      await mutated.save();
      await portfolioDraftService.recordWriteVersion(portfolio._id, OWNER_ID, { source: "owner" });

      await portfolioDraftService.revertVersionToDraft(portfolio._id, 1);

      const listed = await siteTools.listSiteSections({
        ownerId: OWNER_ID,
        siteId: portfolio._id,
      });
      expect(listed.sections[0].id).toBe(String(SECTION_ID));

      const saved = await portfolioDraftService.updateDraftSection(
        portfolio._id,
        String(SECTION_ID),
        { name: "Updated After Revert" }
      );
      expect(saved.sections.id(String(SECTION_ID)).data.name).toBe("Updated After Revert");

      const liveAfter = await Portfolio.findById(portfolio._id).lean();
      expect(liveAfter.title).toBe("Draft v1");
      expect(liveAfter.publishedVersionNumber).toBe(1);
    });

    it("retains the published version after many write versions", async () => {
      const portfolio = await createPortfolioWithSection();
      await portfolioDraftService.ensureDraft(portfolio._id);
      const draft = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      draft.title = "Published once";
      await draft.save();

      const { versionNumber } = await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);
      expect(versionNumber).toBe(1);

      for (let i = 0; i < 25; i += 1) {
        const d = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
        d.title = `write-${i}`;
        await d.save();
        await portfolioDraftService.recordWriteVersion(portfolio._id, OWNER_ID, { source: "ai" });
      }

      const publishedRow = await PortfolioVersion.findOne({
        portfolioId: portfolio._id,
        versionNumber: 1,
      }).lean();
      expect(publishedRow).not.toBeNull();

      const count = await PortfolioVersion.countDocuments({ portfolioId: portfolio._id });
      expect(count).toBeGreaterThan(portfolioDraftService.MAX_VERSIONS_PER_SITE);
    });

    it("issues fresh ids for duplicate or invalid sectionRef without crashing", async () => {
      const portfolio = await createPortfolioWithSection();
      const dupRef = String(SECTION_ID);
      const snap = {
        title: "Snap",
        slug: portfolio.slug,
        visibility: "private",
        hideBranding: false,
        socialLinks: {},
        themeId: "",
        themeTokens: {},
        layoutMode: "auto",
        pageBannerDefaults: {},
        navBrand: {},
        subUserSettings: {},
        sections: [
          {
            sectionRef: dupRef,
            type: "summary",
            order: 0,
            visible: true,
            data: { name: "A" },
          },
          {
            sectionRef: dupRef,
            type: "hero",
            order: 1,
            visible: true,
            data: { practiceName: "B" },
          },
          {
            sectionRef: "not-a-valid-object-id",
            type: "services",
            order: 2,
            visible: true,
            data: { sectionTitle: "C" },
          },
        ],
      };

      await PortfolioVersion.create({
        portfolioId: portfolio._id,
        versionNumber: 99,
        publishedAt: new Date(),
        publishedBy: OWNER_ID,
        source: "owner",
        snapshot: snap,
      });

      await portfolioDraftService.revertVersionToDraft(portfolio._id, 99);

      const draft = await PortfolioDraft.findOne({ portfolioId: portfolio._id }).lean();
      const ids = draft.sections.map((s) => String(s._id));
      expect(ids[0]).toBe(dupRef);
      expect(new Set(ids).size).toBe(3);
      expect(ids[1]).not.toBe(dupRef);
      expect(mongoose.Types.ObjectId.isValid(ids[2])).toBe(true);
    });
  });
});