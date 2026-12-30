const mongoose = require("mongoose");
const User = require("../../../shared/models/User");
const Portfolio = require("../models/Portfolio");
const PortfolioDraft = require("../models/PortfolioDraft");
const PortfolioVersion = require("../models/PortfolioVersion");
const portfolioService = require("../portfolio.service");
const portfolioDraftService = require("../portfolioDraft.service");
const { updateSiteSettings } = require("../../public-api/siteTools.service");

const LEGACY_FLAG = "FEATURE_PORTFOLIO_LEGACY_SECTION_COMPAT_ENABLED";
const PRE_FLAG = "FEATURE_PORTFOLIO_EDIT_PREVALIDATION_ENABLED";
const PRE_EDIT = "FEATURE_MCP_PRE_EDIT_VERSION_ENABLED";
const DRAFTS = "SITE_DRAFTS_ENABLED";
const LEGACY_TYPE = "legacyUnsupportedBlock";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createOwner() {
  const id = nonce();
  return User.create({
    username: `leg_${id}`,
    email: `leg.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

async function createLegacyPortfolio(ownerId) {
  const slug = `leg-site-${nonce()}`;
  const legacyData = { widget: "preserved-value" };
  const section = {
    type: LEGACY_TYPE,
    order: 0,
    visible: true,
    data: legacyData,
  };
  return Portfolio.create({
    owner: ownerId,
    slug,
    title: "Legacy site",
    template: "unified",
    visibility: "public",
    sections: [section],
  });
}

async function stampLegacyLayoutMode(siteId) {
  await Portfolio.updateOne(
    { _id: siteId },
    { $set: { layoutMode: "legacy-layout" } },
    { strict: false }
  );
}

async function versionSnapshotForSite(siteId) {
  const site = await Portfolio.findById(siteId).lean();
  return {
    title: site.title || "",
    slug: site.slug || "",
    visibility: site.visibility || "private",
    hideBranding: Boolean(site.hideBranding),
    socialLinks: site.socialLinks || {},
    themeId: site.themeId || "",
    themeTokens: site.themeTokens || {},
    layoutMode: site.layoutMode || "auto",
    pageBannerDefaults: site.pageBannerDefaults || {},
    navBrand: site.navBrand || {},
    subUserSettings: site.subUserSettings || {},
    sections: (site.sections || []).map((s, index) => ({
      sectionRef: String(s._id),
      type: s.type,
      order: s.order ?? index,
      visible: s.visible !== false,
      data: s.data ?? {},
    })),
  };
}

function legacySectionFrom(site) {
  const s = site.sections[0];
  return {
    _id: s._id,
    type: s.type,
    order: s.order,
    visible: s.visible,
    data: s.data,
  };
}

describe("portfolio legacy section compat", () => {
  let savedLegacy;
  let savedPre;
  let savedDrafts;

  beforeEach(() => {
    savedLegacy = process.env[LEGACY_FLAG];
    savedPre = process.env[PRE_FLAG];
    savedDrafts = process.env[DRAFTS];
    process.env[DRAFTS] = "true";
    process.env[PRE_FLAG] = "true";
    process.env[LEGACY_FLAG] = "true";
  });

  afterEach(() => {
    if (savedLegacy === undefined) delete process.env[LEGACY_FLAG];
    else process.env[LEGACY_FLAG] = savedLegacy;
    if (savedPre === undefined) delete process.env[PRE_FLAG];
    else process.env[PRE_FLAG] = savedPre;
    if (savedDrafts === undefined) delete process.env[DRAFTS];
    else process.env[DRAFTS] = savedDrafts;
  });

  describe("both flags on", () => {
    it("allows unrelated title update from dashboard while preserving legacy section", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const before = legacySectionFrom(site);

      await portfolioService.updatePortfolio(site._id, { title: "Renamed title" });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.title).toBe("Renamed title");
      const legacy = draft.sections.find((s) => String(s._id) === String(before._id));
      expect(legacy.type).toBe(LEGACY_TYPE);
      expect(legacy.data).toMatchObject(before.data);
      expect(legacy.visible).toBe(true);
      expect(legacy.order).toBe(0);
    });

    it("allows unrelated title update through MCP", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const before = legacySectionFrom(site);

      await updateSiteSettings({
        ownerId: owner._id,
        siteId: site._id,
        source: "mcp",
        settings: { title: "MCP title" },
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const legacy = draft.sections.find((s) => String(s._id) === String(before._id));
      expect(legacy.type).toBe(LEGACY_TYPE);
      expect(legacy.data).toMatchObject(before.data);
    });

    it("MCP title-only update with legacy layoutMode succeeds when no draft exists", async () => {
      const savedPreEdit = process.env[PRE_EDIT];
      process.env[PRE_EDIT] = "true";
      try {
        const owner = await createOwner();
        const site = await createLegacyPortfolio(owner._id);
        await stampLegacyLayoutMode(site._id);

        await updateSiteSettings({
          ownerId: owner._id,
          siteId: site._id,
          source: "mcp",
          settings: { title: "MCP title legacy layout" },
        });

        const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
        expect(draft.title).toBe("MCP title legacy layout");
        expect(draft.layoutMode).toBe("legacy-layout");

        const versions = await PortfolioVersion.find({ portfolioId: site._id })
          .sort({ versionNumber: 1 })
          .lean();
        expect(versions.length).toBeGreaterThanOrEqual(1);
        for (const row of versions) {
          expect(row.snapshot.layoutMode).toBe("legacy-layout");
        }
      } finally {
        if (savedPreEdit === undefined) delete process.env[PRE_EDIT];
        else process.env[PRE_EDIT] = savedPreEdit;
      }
    });

    it("still validates version metadata and snapshot fields when layoutMode is legacy-layout", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      await stampLegacyLayoutMode(site._id);
      const baseSnap = await versionSnapshotForSite(site._id);

      await expect(
        portfolioDraftService.insertVersionRecord(site._id, null, { source: "ai" }, baseSnap)
      ).rejects.toBeTruthy();
      await expect(
        portfolioDraftService.insertVersionRecord(site._id, owner._id, { source: "bogus" }, baseSnap)
      ).rejects.toBeTruthy();
      await expect(
        portfolioDraftService.recordWriteVersion(site._id, null, { source: "ai" })
      ).rejects.toBeTruthy();

      const badVisibility = { ...baseSnap, visibility: "secret" };
      await expect(
        portfolioDraftService.insertVersionRecord(site._id, owner._id, { source: "ai" }, badVisibility)
      ).rejects.toBeTruthy();

      const badSection = {
        ...baseSnap,
        sections: [{ sectionRef: "", type: "", order: 0, visible: true, data: {} }],
      };
      await expect(
        portfolioDraftService.insertVersionRecord(site._id, owner._id, { source: "ai" }, badSection)
      ).rejects.toBeTruthy();

      const wrongLegacyLayout = { ...baseSnap, layoutMode: "other-legacy-layout" };
      await expect(
        portfolioDraftService.insertVersionRecord(
          site._id,
          owner._id,
          { source: "ai" },
          wrongLegacyLayout
        )
      ).rejects.toBeTruthy();

      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);

      const versionNumber = await portfolioDraftService.insertVersionRecord(
        site._id,
        owner._id,
        { source: "ai" },
        baseSnap
      );
      expect(versionNumber).toBe(1);
      const saved = await PortfolioVersion.findOne({ portfolioId: site._id }).lean();
      expect(saved.snapshot.layoutMode).toBe("legacy-layout");
      expect(saved.publishedBy.toString()).toBe(owner._id.toString());
    });

    it("rejects the same invalid version snapshot when layoutMode is auto", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const baseSnap = await versionSnapshotForSite(site._id);
      expect(baseSnap.layoutMode).toBe("auto");

      const badVisibility = { ...baseSnap, visibility: "secret" };
      await expect(
        portfolioDraftService.insertVersionRecord(site._id, owner._id, { source: "ai" }, badVisibility)
      ).rejects.toBeTruthy();
      await expect(
        portfolioDraftService.insertVersionRecord(site._id, null, { source: "ai" }, baseSnap)
      ).rejects.toBeTruthy();
    });

    it("MCP title-only update with legacy layoutMode succeeds when a draft already exists", async () => {
      const savedPreEdit = process.env[PRE_EDIT];
      process.env[PRE_EDIT] = "true";
      try {
        const owner = await createOwner();
        const site = await createLegacyPortfolio(owner._id);
        await stampLegacyLayoutMode(site._id);
        await portfolioService.updatePortfolio(site._id, { title: "Owner draft title" });

        await updateSiteSettings({
          ownerId: owner._id,
          siteId: site._id,
          source: "mcp",
          settings: { title: "MCP title after draft" },
        });

        const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
        expect(draft.title).toBe("MCP title after draft");
        expect(draft.layoutMode).toBe("legacy-layout");
        expect(draft.source).toBe("ai");
      } finally {
        if (savedPreEdit === undefined) delete process.env[PRE_EDIT];
        else process.env[PRE_EDIT] = savedPreEdit;
      }
    });

    it("accepts full save payload with unchanged legacy section", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const legacy = legacySectionFrom(site);

      await portfolioService.updatePortfolio(site._id, {
        title: "Legacy site",
        sections: [legacy, { type: "summary", order: 1, data: { headline: "S" }, visible: true }],
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.sections.length).toBe(2);
      const kept = draft.sections.find((s) => String(s._id) === String(legacy._id));
      expect(kept.type).toBe(LEGACY_TYPE);
      expect(kept.data).toMatchObject(legacy.data);
    });

    it("adds a supported section while preserving legacy section", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const legacy = legacySectionFrom(site);

      await portfolioService.addSection(site._id, "summary", { headline: "Added" });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.sections.length).toBe(2);
      const kept = draft.sections.find((s) => String(s._id) === String(legacy._id));
      expect(kept.type).toBe(LEGACY_TYPE);
    });

    it("rejects new unsupported section before draft write", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);

      await expect(
        portfolioService.addSection(site._id, LEGACY_TYPE, { other: true })
      ).rejects.toBeTruthy();
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
      expect(await PortfolioVersion.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects changed legacy data before draft write", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const legacy = legacySectionFrom(site);

      await expect(
        portfolioService.updatePortfolio(site._id, {
          sections: [{ ...legacy, data: { widget: "changed" } }],
        })
      ).rejects.toMatchObject({ code: "LEGACY_SECTION_DATA_CHANGE" });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("rejects unknown section id in sections payload before draft write", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const bogusId = new mongoose.Types.ObjectId();

      await expect(
        portfolioService.updatePortfolio(site._id, {
          sections: [
            {
              _id: bogusId,
              type: "summary",
              order: 0,
              data: {},
              visible: true,
            },
          ],
        })
      ).rejects.toMatchObject({ code: "INVALID_SECTION_ID" });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("still rejects invalid title before write", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);

      await expect(portfolioService.updatePortfolio(site._id, { title: 99 })).rejects.toMatchObject({
        status: 400,
      });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });

    it("allows title-only update when stored section count exceeds the limit", async () => {
      const owner = await createOwner();
      const sections = Array.from({ length: 25 }, (_, order) => ({
        type: LEGACY_TYPE,
        order,
        visible: true,
        data: { slot: order },
      }));
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `leg-many-${nonce()}`,
        title: "Many sections",
        template: "unified",
        visibility: "public",
        sections,
      });

      await portfolioService.updatePortfolio(site._id, { title: "Still many" });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.title).toBe("Still many");
      expect(draft.sections).toHaveLength(25);
    });

    it("allows sections update when stored layoutMode is an invalid legacy value", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      await Portfolio.updateOne(
        { _id: site._id },
        { $set: { layoutMode: "not-a-real-mode" } },
        { strict: false }
      );
      const legacy = legacySectionFrom(await Portfolio.findById(site._id).lean());

      await portfolioService.updatePortfolio(site._id, {
        title: "Legacy site",
        sections: [legacy],
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.layoutMode).toBe("not-a-real-mode");
      expect(draft.sections[0].type).toBe(LEGACY_TYPE);
    });

    it("allows title-only update when another stored field would fail full-document validation", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      await Portfolio.updateOne(
        { _id: site._id },
        { $set: { layoutMode: "not-a-real-mode" } },
        { strict: false }
      );

      await portfolioService.updatePortfolio(site._id, { title: "Title without revalidating layout" });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(draft.title).toBe("Title without revalidating layout");
      expect(draft.layoutMode).toBe("not-a-real-mode");
    });

    it("accepts legacy data with different key order in sections update", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      await Portfolio.updateOne(
        { _id: site._id, "sections.0.type": LEGACY_TYPE },
        { $set: { "sections.0.data": { widget: "preserved-value", meta: { y: 1, x: 2 } } } }
      );
      const refreshed = await Portfolio.findById(site._id).lean();
      const legacy = legacySectionFrom(refreshed);
      const reorderedData = { meta: { x: 2, y: 1 }, widget: "preserved-value" };

      await portfolioService.updatePortfolio(site._id, {
        sections: [{ ...legacy, data: reorderedData }],
      });

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const kept = draft.sections.find((s) => String(s._id) === String(legacy._id));
      expect(kept.data).toMatchObject(legacy.data);
    });

    it("rejects revealing a hidden legacy section via visibility API", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);
      const legacy = legacySectionFrom(site);
      await Portfolio.updateOne(
        { _id: site._id, "sections._id": legacy._id },
        { $set: { "sections.$.visible": false } }
      );

      await expect(
        portfolioDraftService.setDraftSectionVisibility(site._id, legacy._id, true)
      ).rejects.toMatchObject({ code: "LEGACY_SECTION_REVEAL" });
    });
  });

  describe.each([
    ["legacy unset", undefined],
    ["legacy false", "false"],
    ["legacy TRUE", "TRUE"],
  ])("prevalidation on, compat %s", (_label, legacyValue) => {
    beforeEach(() => {
      process.env[PRE_FLAG] = "true";
      process.env[DRAFTS] = "true";
      if (legacyValue === undefined) delete process.env[LEGACY_FLAG];
      else process.env[LEGACY_FLAG] = legacyValue;
    });

    it("rejects title-only update on a portfolio with a legacy section", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);

      await expect(
        portfolioService.updatePortfolio(site._id, { title: "Should not draft" })
      ).rejects.toMatchObject({ code: "UNSUPPORTED_BLOCK_NEED" });
      expect(await PortfolioDraft.countDocuments({ portfolioId: site._id })).toBe(0);
    });
  });

  describe.each([
    ["legacy unset", undefined, "true"],
    ["legacy false", "false", "true"],
    ["legacy TRUE", "TRUE", "true"],
    ["legacy on prevalidation off", "true", undefined],
  ])("parity %s", (_label, legacyValue, preValue) => {
    beforeEach(() => {
      if (legacyValue === undefined) delete process.env[LEGACY_FLAG];
      else process.env[LEGACY_FLAG] = legacyValue;
      if (preValue === undefined) delete process.env[PRE_FLAG];
      else process.env[PRE_FLAG] = preValue;
    });

    it("does not preserve legacy on unrelated title when compat inactive", async () => {
      const owner = await createOwner();
      const site = await createLegacyPortfolio(owner._id);

      await expect(
        portfolioService.addSection(site._id, "summary", { headline: "x" })
      ).rejects.toBeTruthy();
    });
  });
});