const express = require("express");
const request = require("supertest");
const Portfolio = require("../models/Portfolio");
const User = require("../../../shared/models/User");
const { createKey } = require("../../public-api/apiKey.service");
const { mountPublicApi } = require("../../public-api/mount");
const { mountMcp } = require("../../public-api/mcp");
const { validateComponentProps } = require("../models/componentSchemas");
const {
  componentIdForBlockType,
  FEATURE_GATED_COMPONENTS,
  buildPuckConfig,
} = require("../models/componentRegistry");
const { BLOCK_TYPES } = require("../models/blockTypes");
const {
  puckPropsToSectionData,
  sectionDataToPuckProps,
} = require("../models/featureComponentAdapters");
const { isFeatureComponentCaseStudyEnabled } = require("../../../shared/config/featureComponentCaseStudy");

const TEST_USER_ID = "507f1f77bcf86cd799439016";

jest.mock("../../../shared/middleware/auth", () => (req, _res, next) => {
  req.user = { _id: TEST_USER_ID, id: TEST_USER_ID, email: "owner@example.test" };
  next();
});

jest.mock("../../../shared/services/s3Service", () => ({
  deleteManyByPrefix: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("openai", () =>
  jest.fn().mockImplementation(() => ({
    chat: { completions: { create: jest.fn() } },
  }))
);

const portfolioRoutes = require("../portfolio.routes");

const ownerApp = express();
ownerApp.use(express.json());
ownerApp.use("/api/portfolios", portfolioRoutes);

const publicApp = express();
publicApp.use(express.json());
mountPublicApi(publicApp);

const mcpApp = express();
mcpApp.use(express.json());
mountMcp(mcpApp);

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createOwnerPortfolio(template, overrides = {}) {
  return Portfolio.create({
    owner: TEST_USER_ID,
    template,
    title: "Case Study Demo",
    visibility: "public",
    slug: `cs-${nonce()}`,
    sections: [{ type: "hero", order: 0, data: { headline: "Welcome" } }],
    ...overrides,
  });
}

async function issueWriteKey() {
  return createKey({
    userId: TEST_USER_ID,
    scopes: ["sites:read", "sites:write"],
    name: `Write-${nonce()}`,
  });
}

function sampleCaseStudyProps(overrides = {}) {
  return {
    title: "Synthetic analytics rollout @example.test",
    client: "Example Test Org",
    industry: "Technology",
    challenge: "Replace manual reporting with an automated pipeline for @example.test demos.",
    solution: "Built a batch workflow documented at https://example.test/case-studies/solution.",
    outcome: "Reduced manual steps for internal demo operators.",
    tools: [{ entry: "Python" }, { entry: "PostgreSQL" }],
    metrics: [{ entry: "40% faster reporting cycles" }],
    link: "https://example.test/case-studies/synthetic",
    ...overrides,
  };
}

function seedLegacyCaseStudySections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "caseStudy",
      order: 1,
      data: {
        title: "Legacy case study",
        client: "Example Test Co",
        industry: "Services",
        challenge: "Legacy challenge",
        solution: "Legacy solution",
        outcome: "Legacy outcome",
        tools: ["LegacyTool"],
        metrics: ["Legacy metric"],
        link: "javascript:legacy-case",
        editorNote: "preserve-cs-meta",
      },
    },
    {
      type: "services",
      order: 2,
      data: {
        title: "Offerings",
        items: [{ title: "Synthetic service", description: "For @example.test only." }],
      },
    },
  ];
}

describe("CaseStudy feature component", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.caseStudy = process.env.FEATURE_COMPONENT_CASE_STUDY_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_CASE_STUDY_ENABLED: envSnapshot.caseStudy,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    delete process.env.FEATURE_COMPONENT_CASE_STUDY_ENABLED;
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `cs_owner_${nonce()}`,
        email: `cs.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("FEATURE_COMPONENT_CASE_STUDY_ENABLED=false", () => {
    it("treats only the literal string true as enabled", () => {
      expect(isFeatureComponentCaseStudyEnabled()).toBe(false);
      for (const value of ["TRUE", "1", "yes", "false", ""]) {
        expect(isFeatureComponentCaseStudyEnabled({ FEATURE_COMPONENT_CASE_STUDY_ENABLED: value })).toBe(
          false
        );
      }
    });

    it("omits CaseStudy from catalogs and leaves stored sections unchanged", async () => {
      const catalogOff = JSON.stringify(buildPuckConfig());
      expect(catalogOff).not.toContain('"CaseStudy"');
      expect(componentIdForBlockType("caseStudy")).toBeNull();

      const site = await createOwnerPortfolio("agent", {
        sections: seedLegacyCaseStudySections(),
      });
      const caseSection = site.sections.find((s) => s.type === "caseStudy");
      const caseSectionId = caseSection._id.toString();
      const servicesSectionId = site.sections.find((s) => s.type === "services")._id.toString();
      const writeKey = await issueWriteKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.CaseStudy).toBeUndefined();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "CaseStudy", props: sampleCaseStudyProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_CASE_STUDY_DISABLED");

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${caseSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleCaseStudyProps({ title: "Hacked" }) });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const reordered = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components/reorder`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ sectionIds: [caseSectionId, servicesSectionId] });
      expect(reordered.status).toBe(400);

      const after = await Portfolio.findById(site._id).lean();
      const stored = after.sections.find((s) => s._id.toString() === caseSectionId);
      expect(stored.data).toEqual(caseSection.data);
      expect(stored.data.link).toBe("javascript:legacy-case");
      expect(stored.data.editorNote).toBe("preserve-cs-meta");
    });
  });

  describe("FEATURE_COMPONENT_CASE_STUDY_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_CASE_STUDY_ENABLED = "true";
    });

    it("lists CaseStudy for agent, projectManager, and dataScientist templates", async () => {
      expect(BLOCK_TYPES.caseStudy.templates).toEqual(
        expect.arrayContaining(["agent", "projectManager", "dataScientist"])
      );
      for (const template of ["agent", "projectManager", "dataScientist"]) {
        const site = await createOwnerPortfolio(template);
        const listed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
        expect(listed.body.config.components.CaseStudy).toMatchObject({
          label: "Case study",
          metadata: { blockType: "caseStudy" },
        });
      }
    });

    it("rejects dangerous link schemes on writes", () => {
      for (const bad of [
        "javascript:alert(1)",
        "data:text/html,evil",
        "vbscript:msgbox(1)",
        "//evil.example.test",
      ]) {
        expect(() => validateComponentProps("CaseStudy", sampleCaseStudyProps({ link: bad }))).toThrow(
          /http\(s\)|same-site path/i
        );
      }
    });

    it("accepts https, http, and same-site links and round-trips adapters", () => {
      const https = validateComponentProps(
        "CaseStudy",
        sampleCaseStudyProps({ link: "https://example.test/cases/one" })
      );
      expect(https.link).toBe("https://example.test/cases/one");

      const path = validateComponentProps(
        "CaseStudy",
        sampleCaseStudyProps({ link: "/portfolio/case-studies/one" })
      );
      expect(path.link).toBe("/portfolio/case-studies/one");

      const existing = {
        editorNote: "keep-me",
        title: "Old",
        tools: ["Legacy"],
        metrics: ["M1"],
        link: "https://example.test/legacy",
      };
      const puck = sectionDataToPuckProps("CaseStudy", existing);
      expect(puck.tools).toEqual([{ entry: "Legacy" }]);
      const roundTrip = puckPropsToSectionData(
        "CaseStudy",
        { ...puck, ...sampleCaseStudyProps() },
        "agent",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep-me");
      expect(roundTrip.tools[0]).toBe("Python");
      expect(roundTrip.link).toBe("https://example.test/case-studies/synthetic");
    });

    it("adds CaseStudy via public API without customer PII fields", async () => {
      const site = await createOwnerPortfolio("agent");
      const writeKey = await issueWriteKey();
      const res = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "CaseStudy", props: sampleCaseStudyProps() });
      expect(res.status).toBe(201);
      expect(res.body.data.section.type).toBe("CaseStudy");
      expect(res.body.data.section.blockType).toBe("caseStudy");
      expect(JSON.stringify(res.body)).not.toMatch(/customerEmail|customerName/i);
      expect(FEATURE_GATED_COMPONENTS.CaseStudy.disabledCode).toBe(
        "FEATURE_COMPONENT_CASE_STUDY_DISABLED"
      );
    });
  });
});