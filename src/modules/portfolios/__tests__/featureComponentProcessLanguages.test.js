const express = require("express");
const request = require("supertest");
const Portfolio = require("../models/Portfolio");
const User = require("../../../shared/models/User");
const { createKey } = require("../../public-api/apiKey.service");
const { mountPublicApi } = require("../../public-api/mount");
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
const { isComponentProcessEnabled } = require("../../../shared/config/featureComponentProcess");
const { isComponentLanguagesEnabled } = require("../../../shared/config/featureComponentLanguages");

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

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createOwnerPortfolio(template, overrides = {}) {
  return Portfolio.create({
    owner: TEST_USER_ID,
    template,
    title: "Process Languages Demo",
    visibility: "public",
    slug: `pl-${nonce()}`,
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

function sampleProcessProps(overrides = {}) {
  return {
    sectionTitle: "Workflow @example.test",
    steps: [
      {
        number: 1,
        title: "Request a quote",
        description: "Contact the team via the site form for @example.test demos.",
      },
      {
        number: 2,
        title: "Confirm scope",
        description: "Review the synthetic project brief together.",
      },
    ],
    ...overrides,
  };
}

function sampleLanguagesProps(overrides = {}) {
  return {
    sectionTitle: "Languages",
    items: [
      { name: "English", proficiency: "Native" },
      { name: "Spanish", proficiency: "Professional" },
    ],
    ...overrides,
  };
}

function seedHandymanProcessSection() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "process",
      order: 1,
      data: {
        sectionTitle: "Legacy process",
        steps: [
          { number: 1, title: "Legacy step", description: "Unchanged legacy copy for @example.test." },
        ],
        editorNote: "preserve-process-meta",
      },
    },
    {
      type: "services",
      order: 2,
      data: {
        title: "Offerings",
        items: [{ title: "Repairs", description: "Synthetic service." }],
      },
    },
  ];
}

function seedAgentLanguagesSection() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "languages",
      order: 1,
      data: {
        sectionTitle: "Legacy languages",
        items: [{ name: "French", proficiency: "Conversational" }],
        editorNote: "preserve-languages-meta",
      },
    },
    {
      type: "services",
      order: 2,
      data: {
        title: "Offerings",
        items: [{ title: "Consulting", description: "Synthetic offering." }],
      },
    },
  ];
}

function setFlags({ processOn, languagesOn }) {
  if (processOn) process.env.FEATURE_COMPONENT_PROCESS_ENABLED = "true";
  else delete process.env.FEATURE_COMPONENT_PROCESS_ENABLED;
  if (languagesOn) process.env.FEATURE_COMPONENT_LANGUAGES_ENABLED = "true";
  else delete process.env.FEATURE_COMPONENT_LANGUAGES_ENABLED;
}

describe("Process and Languages feature components", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.process = process.env.FEATURE_COMPONENT_PROCESS_ENABLED;
    envSnapshot.languages = process.env.FEATURE_COMPONENT_LANGUAGES_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_PROCESS_ENABLED: envSnapshot.process,
      FEATURE_COMPONENT_LANGUAGES_ENABLED: envSnapshot.languages,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    setFlags({ processOn: false, languagesOn: false });
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `pl_owner_${nonce()}`,
        email: `pl.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("independent feature flags", () => {
    it("lists only Process when that flag is on", () => {
      setFlags({ processOn: true, languagesOn: false });
      const config = buildPuckConfig();
      expect(config.components.Process).toBeDefined();
      expect(config.components.Languages).toBeUndefined();
    });

    it("lists only Languages when that flag is on", () => {
      setFlags({ processOn: false, languagesOn: true });
      const config = buildPuckConfig();
      expect(config.components.Languages).toBeDefined();
      expect(config.components.Process).toBeUndefined();
    });

    it("treats only the literal string true as enabled for each flag", () => {
      expect(isComponentProcessEnabled()).toBe(false);
      expect(isComponentLanguagesEnabled()).toBe(false);
      for (const value of ["TRUE", "1", "yes", "false", ""]) {
        expect(isComponentProcessEnabled({ FEATURE_COMPONENT_PROCESS_ENABLED: value })).toBe(false);
        expect(isComponentLanguagesEnabled({ FEATURE_COMPONENT_LANGUAGES_ENABLED: value })).toBe(
          false
        );
      }
    });
  });

  describe("both flags OFF", () => {
    it("omits both from catalogs and keeps stored handyman process + agent languages untouched", async () => {
      const catalogOff = JSON.stringify(buildPuckConfig());
      expect(catalogOff).not.toContain('"Process"');
      expect(catalogOff).not.toContain('"Languages"');
      expect(componentIdForBlockType("process")).toBeNull();
      expect(componentIdForBlockType("languages")).toBeNull();

      const handymanSite = await createOwnerPortfolio("handyman", {
        sections: seedHandymanProcessSection(),
      });
      const agentSite = await createOwnerPortfolio("agent", {
        sections: seedAgentLanguagesSection(),
      });
      const processSection = handymanSite.sections.find((s) => s.type === "process");
      const languagesSection = agentSite.sections.find((s) => s.type === "languages");
      const processSectionId = processSection._id.toString();
      const languagesSectionId = languagesSection._id.toString();
      const writeKey = await issueWriteKey();

      const ownerHandyman = await request(ownerApp).get(
        `/api/portfolios/components?siteId=${handymanSite._id}`
      );
      expect(ownerHandyman.body.config.components.Process).toBeUndefined();
      const ownerAgent = await request(ownerApp).get(
        `/api/portfolios/components?siteId=${agentSite._id}`
      );
      expect(ownerAgent.body.config.components.Languages).toBeUndefined();

      const addProcess = await request(publicApp)
        .post(`/api/public/v1/sites/${handymanSite._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Process", props: sampleProcessProps() });
      expect(addProcess.status).toBe(404);
      expect(addProcess.body.error.code).toBe("FEATURE_COMPONENT_PROCESS_DISABLED");

      const addLanguages = await request(publicApp)
        .post(`/api/public/v1/sites/${agentSite._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Languages", props: sampleLanguagesProps() });
      expect(addLanguages.status).toBe(404);
      expect(addLanguages.body.error.code).toBe("FEATURE_COMPONENT_LANGUAGES_DISABLED");

      const patchedProcess = await request(publicApp)
        .patch(`/api/public/v1/sites/${handymanSite._id}/components/${processSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleProcessProps() });
      expect(patchedProcess.status).toBe(400);
      expect(patchedProcess.body.error.code).toBe("not_a_component");

      const patchedLanguages = await request(publicApp)
        .patch(`/api/public/v1/sites/${agentSite._id}/components/${languagesSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleLanguagesProps() });
      expect(patchedLanguages.status).toBe(400);
      expect(patchedLanguages.body.error.code).toBe("not_a_component");

      const afterHandyman = await Portfolio.findById(handymanSite._id).lean();
      const storedProcess = afterHandyman.sections.find((s) => s._id.toString() === processSectionId);
      expect(storedProcess.data).toEqual(processSection.data);
      expect(storedProcess.data.editorNote).toBe("preserve-process-meta");

      const afterAgent = await Portfolio.findById(agentSite._id).lean();
      const storedLanguages = afterAgent.sections.find(
        (s) => s._id.toString() === languagesSectionId
      );
      expect(storedLanguages.data).toEqual(languagesSection.data);
      expect(storedLanguages.data.editorNote).toBe("preserve-languages-meta");
    });
  });

  describe("FEATURE_COMPONENT_PROCESS_ENABLED=true", () => {
    beforeEach(() => {
      setFlags({ processOn: true, languagesOn: false });
    });

    it("maps process block to handyman template defaults", () => {
      expect(BLOCK_TYPES.process.templates).toEqual(expect.arrayContaining(["handyman"]));
    });

    it("validates props and round-trips adapters", () => {
      const validated = validateComponentProps("Process", sampleProcessProps());
      expect(validated.steps).toHaveLength(2);
      expect(validated.steps[0].title).toBe("Request a quote");

      const existing = { editorNote: "keep-process", sectionTitle: "Old", steps: [] };
      const puck = sectionDataToPuckProps("Process", existing, "handyman");
      const roundTrip = puckPropsToSectionData(
        "Process",
        { ...puck, ...sampleProcessProps() },
        "handyman",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep-process");
      expect(roundTrip.steps[1].number).toBe(2);
    });

    it("drops legacy items when persisting steps from a legacy items section", () => {
      const legacy = {
        sectionTitle: "Legacy",
        items: [{ number: 1, title: "Old item", description: "Stale @example.test copy" }],
        editorNote: "keep",
      };
      const puck = sectionDataToPuckProps("Process", legacy, "handyman");
      const roundTrip = puckPropsToSectionData(
        "Process",
        {
          ...puck,
          steps: [{ number: 1, title: "Updated step", description: "New copy" }],
        },
        "handyman",
        legacy
      );
      expect(roundTrip.steps[0].title).toBe("Updated step");
      expect(roundTrip.items).toBeUndefined();
      expect(roundTrip.editorNote).toBe("keep");
    });

    it("adds process via public API on handyman sites", async () => {
      const site = await createOwnerPortfolio("handyman");
      const writeKey = await issueWriteKey();
      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Process", props: sampleProcessProps() });
      expect(added.status).toBe(201);
      expect(added.body.data.section.blockType).toBe("process");
      expect(FEATURE_GATED_COMPONENTS.Process.disabledCode).toBe("FEATURE_COMPONENT_PROCESS_DISABLED");
    });
  });

  describe("FEATURE_COMPONENT_LANGUAGES_ENABLED=true", () => {
    beforeEach(() => {
      setFlags({ processOn: false, languagesOn: true });
    });

    it("maps languages block to agent template defaults", () => {
      expect(BLOCK_TYPES.languages.templates).toEqual(expect.arrayContaining(["agent"]));
    });

    it("validates props and round-trips adapters", () => {
      const validated = validateComponentProps("Languages", sampleLanguagesProps());
      expect(validated.items[0].name).toBe("English");

      const existing = { editorNote: "keep-lang", sectionTitle: "Old", items: [] };
      const puck = sectionDataToPuckProps("Languages", existing, "agent");
      const roundTrip = puckPropsToSectionData(
        "Languages",
        { ...puck, ...sampleLanguagesProps() },
        "agent",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep-lang");
      expect(roundTrip.items[1].proficiency).toBe("Professional");
    });

    it("adds languages via public API on agent sites", async () => {
      const site = await createOwnerPortfolio("agent");
      const writeKey = await issueWriteKey();
      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Languages", props: sampleLanguagesProps() });
      expect(added.status).toBe(201);
      expect(added.body.data.section.blockType).toBe("languages");
      expect(FEATURE_GATED_COMPONENTS.Languages.disabledCode).toBe(
        "FEATURE_COMPONENT_LANGUAGES_DISABLED"
      );
    });
  });
});