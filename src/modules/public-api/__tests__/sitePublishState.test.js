const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const portfolioDraftService = require("../../portfolios/portfolioDraft.service");
const { getSiteStatus } = require("../siteTools.service");

const FLAG = "FEATURE_SITE_PUBLISH_STATE_ENABLED";
const DRAFTS = "SITE_DRAFTS_ENABLED";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createOwner() {
  const id = nonce();
  return User.create({
    username: `sps_${id}`,
    email: `sps.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

describe("site publish state", () => {
  let savedFlag;
  let savedDrafts;

  beforeEach(() => {
    savedFlag = process.env[FLAG];
    savedDrafts = process.env[DRAFTS];
    process.env[DRAFTS] = "true";
  });

  afterEach(() => {
    if (savedFlag === undefined) delete process.env[FLAG];
    else process.env[FLAG] = savedFlag;
    if (savedDrafts === undefined) delete process.env[DRAFTS];
    else process.env[DRAFTS] = savedDrafts;
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[FLAG] = "true";
    });

    it("reports null published version for never-published sites", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `sps-${nonce()}`,
        title: "Draft site",
        template: "unified",
        visibility: "private",
        sections: [],
      });
      const status = await getSiteStatus({ ownerId: owner._id, siteId: site._id });
      expect(status.publishedVersionNumber).toBeNull();
      expect(status.hasUnpublishedChanges).toBe(false);
      expect(status.changedFields).toEqual([]);
    });

    it("detects unpublished draft edits after publish", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `sps-${nonce()}`,
        title: "Live title",
        template: "unified",
        visibility: "public",
        sections: [],
      });
      await portfolioDraftService.publishDraft(site._id, owner._id);
      await PortfolioDraft.findOneAndUpdate(
        { portfolioId: site._id },
        { $set: { title: "Edited draft title" } },
        { upsert: true }
      );
      const status = await getSiteStatus({ ownerId: owner._id, siteId: site._id });
      expect(status.publishedVersionNumber).toBe(1);
      expect(status.hasUnpublishedChanges).toBe(true);
      expect(status.changedFields).toContain("title");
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

    it("omits publish state fields on site status", async () => {
      const owner = await createOwner();
      const site = await Portfolio.create({
        owner: owner._id,
        slug: `sps-par-${nonce()}`,
        title: "Site",
        template: "unified",
        visibility: "public",
        sections: [],
      });
      const status = await getSiteStatus({ ownerId: owner._id, siteId: site._id });
      expect(status.publishedVersionNumber).toBeUndefined();
      expect(status.hasUnpublishedChanges).toBeUndefined();
      expect(status.changedFields).toBeUndefined();
    });
  });
});