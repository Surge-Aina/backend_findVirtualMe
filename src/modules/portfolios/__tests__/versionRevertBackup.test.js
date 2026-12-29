const mongoose = require("mongoose");
const Portfolio = require("../models/Portfolio");
const PortfolioDraft = require("../models/PortfolioDraft");
const PortfolioVersion = require("../models/PortfolioVersion");
const portfolioDraftService = require("../portfolioDraft.service");
const siteTools = require("../../public-api/siteTools.service");

const OWNER_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439011");
const flagSnapshot = process.env.FEATURE_VERSION_REVERT_BACKUP_ENABLED;
const draftsSnapshot = process.env.SITE_DRAFTS_ENABLED;

async function createPrivatePortfolio() {
  return Portfolio.create({
    owner: OWNER_ID,
    template: "agent",
    title: "Backup Test",
    visibility: "private",
    slug: `revert-backup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sections: [{ type: "summary", order: 0, visible: true, data: { name: "A" } }],
  });
}

describe("version revert backup", () => {
  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env.FEATURE_VERSION_REVERT_BACKUP_ENABLED;
    else process.env.FEATURE_VERSION_REVERT_BACKUP_ENABLED = flagSnapshot;
    if (draftsSnapshot === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = draftsSnapshot;
  });

  it("flag off: revert does not add previousVersionNumber", async () => {
    delete process.env.FEATURE_VERSION_REVERT_BACKUP_ENABLED;
    process.env.SITE_DRAFTS_ENABLED = "true";
    const portfolio = await createPrivatePortfolio();
    await portfolioDraftService.ensureDraft(portfolio._id);
    const draft = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
    draft.title = "Draft First";
    await draft.save();
    await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);
    const countBefore = await PortfolioVersion.countDocuments({ portfolioId: portfolio._id });
    const result = await portfolioDraftService.revertVersionToDraft(portfolio._id, 1, OWNER_ID);
    expect(result.previousVersionNumber).toBeUndefined();
    expect(await PortfolioVersion.countDocuments({ portfolioId: portfolio._id })).toBe(countBefore);
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env.FEATURE_VERSION_REVERT_BACKUP_ENABLED = "true";
      process.env.SITE_DRAFTS_ENABLED = "true";
    });

    it("first publish stores public visibility in the version snapshot", async () => {
      const portfolio = await createPrivatePortfolio();
      await portfolioDraftService.ensureDraft(portfolio._id);
      const { versionNumber } = await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);
      const version = await PortfolioVersion.findOne({
        portfolioId: portfolio._id,
        versionNumber,
      }).lean();
      expect(version.snapshot.visibility).toBe("public");
    });

    it("saves dashboard draft before revert and can restore via previousVersionNumber", async () => {
      const portfolio = await createPrivatePortfolio();
      await portfolioDraftService.ensureDraft(portfolio._id);
      const d1 = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      d1.title = "Published Title";
      await d1.save();
      await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);

      const d2 = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      d2.title = "Dashboard Draft To Save";
      await d2.save();

      const revertResult = await portfolioDraftService.revertVersionToDraft(
        portfolio._id,
        1,
        OWNER_ID
      );
      expect(revertResult.previousVersionNumber).toBeGreaterThan(1);
      const afterRevert = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      expect(afterRevert.title).toBe("Published Title");

      await portfolioDraftService.revertVersionToDraft(
        portfolio._id,
        revertResult.previousVersionNumber,
        OWNER_ID
      );
      const restored = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      expect(restored.title).toBe("Dashboard Draft To Save");
    });

    it("does not save duplicate backup when revert is a no-op", async () => {
      const portfolio = await createPrivatePortfolio();
      await portfolioDraftService.ensureDraft(portfolio._id);
      const d = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      d.title = "Stable";
      await d.save();
      await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);
      const countAfterPublish = await PortfolioVersion.countDocuments({ portfolioId: portfolio._id });

      const revertResult = await portfolioDraftService.revertVersionToDraft(
        portfolio._id,
        1,
        OWNER_ID
      );
      expect(revertResult.previousVersionNumber).toBeUndefined();
      expect(await PortfolioVersion.countDocuments({ portfolioId: portfolio._id })).toBe(
        countAfterPublish
      );
    });

    it("rejects invalid versionNumber before writes", async () => {
      const portfolio = await createPrivatePortfolio();
      await portfolioDraftService.ensureDraft(portfolio._id);
      await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);
      const draft = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      draft.title = "Mutated";
      await draft.save();
      await expect(
        portfolioDraftService.revertVersionToDraft(portfolio._id, "2.5", OWNER_ID)
      ).rejects.toMatchObject({ name: "VersionRevertBackupError" });
      const unchanged = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      expect(unchanged.title).toBe("Mutated");
    });

    it("MCP revert response includes previousVersionNumber", async () => {
      const portfolio = await createPrivatePortfolio();
      await portfolioDraftService.ensureDraft(portfolio._id);
      const d = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      d.title = "V1";
      await d.save();
      await portfolioDraftService.publishDraft(portfolio._id, OWNER_ID);
      const d2 = await PortfolioDraft.findOne({ portfolioId: portfolio._id });
      d2.title = "Working";
      await d2.save();

      const response = await siteTools.revertSiteVersion({
        ownerId: OWNER_ID,
        siteId: portfolio._id,
        versionNumber: 1,
        source: "mcp",
      });
      expect(response.previousVersionNumber).toBeGreaterThan(1);
    });
  });
});