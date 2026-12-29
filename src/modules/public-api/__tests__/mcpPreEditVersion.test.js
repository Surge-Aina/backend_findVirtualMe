const mongoose = require("mongoose");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const PortfolioVersion = require("../../portfolios/models/PortfolioVersion");
const portfolioDraftService = require("../../portfolios/portfolioDraft.service");
const { updateSiteSection } = require("../coreSectionEdit.service");
const { updateSiteContent } = require("../siteTools.service");
const { updateSiteTheme } = require("../themePatch.service");
const { updateSiteDesign } = require("../siteDesign.service");

const FLAG = "FEATURE_MCP_PRE_EDIT_VERSION_ENABLED";
const DRAFTS = "SITE_DRAFTS_ENABLED";
const CORE_FLAG = "FEATURE_MCP_CORE_SECTION_EDIT_ENABLED";
const THEME_FLAG = "FEATURE_MCP_THEME_PATCH_ENABLED";
const DESIGN_FLAG = "FEATURE_MCP_SITE_DESIGN_SETTINGS_ENABLED";
const saved = {
  [FLAG]: process.env[FLAG],
  [DRAFTS]: process.env[DRAFTS],
  [CORE_FLAG]: process.env[CORE_FLAG],
  [THEME_FLAG]: process.env[THEME_FLAG],
  [DESIGN_FLAG]: process.env[DESIGN_FLAG],
};

const OWNER_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439012");

async function createAgentSite() {
  return Portfolio.create({
    owner: OWNER_ID,
    template: "agent",
    title: "Pre-edit site",
    visibility: "private",
    slug: `pre-edit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sections: [
      {
        type: "summary",
        order: 0,
        visible: true,
        data: { name: "Original Name", title: "Role", summary: "Bio text" },
      },
    ],
  });
}

describe("MCP pre-edit version", () => {
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  describe.each([
    ["unset", undefined],
    ["false", "false"],
    ["TRUE", "TRUE"],
  ])("parity when flag off (%s)", (_label, value) => {
    beforeEach(() => {
      process.env[DRAFTS] = "true";
      process.env[CORE_FLAG] = "true";
      if (value === undefined) delete process.env[FLAG];
      else process.env[FLAG] = value;
    });

    it("does not add previousVersionNumber on MCP section edit", async () => {
      const portfolio = await createAgentSite();
      const sectionId = portfolio.sections[0]._id.toString();
      const result = await updateSiteSection({
        auth: { user: { _id: OWNER_ID }, authType: "oauth" },
        siteId: portfolio._id,
        sectionId,
        fields: { name: "Edited Once" },
      });
      expect(result.previousVersionNumber).toBeUndefined();
    });

    it("keeps versionNumber before draftOnly on theme patch response", async () => {
      process.env[THEME_FLAG] = "true";
      const portfolio = await createAgentSite();
      const result = await updateSiteTheme({
        auth: { user: { _id: OWNER_ID }, authType: "oauth" },
        siteId: portfolio._id,
        colors: { page: "#111111" },
      });
      expect(Object.keys(result)).toEqual([
        "siteId",
        "themeId",
        "themeTokens",
        "versionNumber",
        "draftOnly",
      ]);
      expect(result.previousVersionNumber).toBeUndefined();
    });

    it("keeps versionNumber before draftOnly on site design response", async () => {
      process.env[DESIGN_FLAG] = "true";
      const portfolio = await createAgentSite();
      const result = await updateSiteDesign({
        auth: { user: { _id: OWNER_ID }, authType: "oauth" },
        siteId: portfolio._id,
        layoutMode: "stacked",
      });
      expect(Object.keys(result)).toEqual([
        "siteId",
        "template",
        "layoutMode",
        "navBrand",
        "versionNumber",
        "draftOnly",
      ]);
      expect(result.previousVersionNumber).toBeUndefined();
    });

    it("creates draft before returning 400 on invalid MCP site content (main parity)", async () => {
      process.env[DRAFTS] = "true";
      const portfolio = await createAgentSite();
      expect(await PortfolioDraft.countDocuments({ portfolioId: portfolio._id })).toBe(0);
      await expect(
        updateSiteContent({
          ownerId: OWNER_ID,
          siteId: portfolio._id,
          source: "mcp",
          content: { resumeUrl: "javascript:alert(1)" },
        })
      ).rejects.toThrow();
      expect(await PortfolioDraft.countDocuments({ portfolioId: portfolio._id })).toBe(1);
      expect(await PortfolioVersion.countDocuments({ portfolioId: portfolio._id })).toBe(0);
    });
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
      process.env[DRAFTS] = "true";
      process.env[CORE_FLAG] = "true";
    });

    it("saves original published content as first version on initial MCP edit", async () => {
      const portfolio = await createAgentSite();
      const sectionId = portfolio.sections[0]._id.toString();
      const first = await updateSiteSection({
        auth: { user: { _id: OWNER_ID }, authType: "oauth" },
        siteId: portfolio._id,
        sectionId,
        fields: { name: "MCP Edit A" },
      });
      expect(first.previousVersionNumber).toBe(1);
      expect(first.versionNumber).toBe(2);
      const v1 = await portfolioDraftService.getVersionSnapshot(portfolio._id, 1);
      expect(v1.snapshot.sections[0].data.name).toBe("Original Name");
    });

    it("does not create backup when MCP edit validation fails", async () => {
      const portfolio = await createAgentSite();
      const sectionId = portfolio.sections[0]._id.toString();
      const countBefore = await PortfolioVersion.countDocuments({ portfolioId: portfolio._id });
      await expect(
        updateSiteSection({
          auth: { user: { _id: OWNER_ID }, authType: "oauth" },
          siteId: portfolio._id,
          sectionId,
          fields: { resumeUrl: "javascript:alert(1)" },
        })
      ).rejects.toThrow();
      expect(await PortfolioVersion.countDocuments({ portfolioId: portfolio._id })).toBe(
        countBefore
      );
    });

    it("does not create backup when MCP site content validation fails", async () => {
      const portfolio = await createAgentSite();
      const countBefore = await PortfolioVersion.countDocuments({ portfolioId: portfolio._id });
      await expect(
        updateSiteContent({
          ownerId: OWNER_ID,
          siteId: portfolio._id,
          source: "mcp",
          content: { resumeUrl: "javascript:alert(1)" },
        })
      ).rejects.toThrow();
      expect(await PortfolioVersion.countDocuments({ portfolioId: portfolio._id })).toBe(
        countBefore
      );
    });

    it("does not create or change a draft when site content validation fails", async () => {
      const portfolio = await createAgentSite();
      const publishedBefore = await Portfolio.findById(portfolio._id).select("sections").lean();
      const draftCountBefore = await PortfolioDraft.countDocuments({ portfolioId: portfolio._id });
      await expect(
        updateSiteContent({
          ownerId: OWNER_ID,
          siteId: portfolio._id,
          source: "mcp",
          content: { resumeUrl: "javascript:alert(1)" },
        })
      ).rejects.toThrow();
      expect(await PortfolioDraft.countDocuments({ portfolioId: portfolio._id })).toBe(
        draftCountBefore
      );
      const publishedAfter = await Portfolio.findById(portfolio._id).select("sections").lean();
      expect(publishedAfter.sections).toEqual(publishedBefore.sections);
    });
  });
});