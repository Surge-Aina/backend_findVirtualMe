const mongoose = require("mongoose");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioVersion = require("../../portfolios/models/PortfolioVersion");
const portfolioDraftService = require("../../portfolios/portfolioDraft.service");
const { updateSiteSection } = require("../coreSectionEdit.service");

const FLAG = "FEATURE_MCP_PRE_EDIT_VERSION_ENABLED";
const DRAFTS = "SITE_DRAFTS_ENABLED";
const CORE_FLAG = "FEATURE_MCP_CORE_SECTION_EDIT_ENABLED";
const saved = {
  [FLAG]: process.env[FLAG],
  [DRAFTS]: process.env[DRAFTS],
  [CORE_FLAG]: process.env[CORE_FLAG],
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
  });
});