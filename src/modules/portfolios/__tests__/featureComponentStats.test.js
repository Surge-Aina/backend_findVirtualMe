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
} = require("../models/componentRegistry");
const {
  puckPropsToSectionData,
  sectionDataToPuckProps,
} = require("../models/featureComponentAdapters");

const TEST_USER_ID = "507f1f77bcf86cd799439014";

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

function parseMcpBody(body) {
  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch (_err) {
      return body;
    }
  }
  return body;
}

async function createOwnerPortfolio(overrides = {}) {
  return Portfolio.create({
    owner: TEST_USER_ID,
    template: "healthcare",
    title: "Stats Demo Site",
    visibility: "public",
    slug: `stats-${nonce()}`,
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

async function issueReadKey() {
  return createKey({
    userId: TEST_USER_ID,
    scopes: ["sites:read"],
    name: `Read-${nonce()}`,
  });
}

function sampleStatsProps(overrides = {}) {
  return {
    yearsExperience: "15",
    patientsServed: "5,000",
    successRate: "98%",
    doctorsCount: "8",
    visibility: {
      yearsExperience: true,
      patientsServed: true,
      successRate: false,
      doctorsCount: true,
    },
    showStatsSection: true,
    ...overrides,
  };
}

function healthcareStatsLegacySection() {
  return {
    type: "stats",
    order: 1,
    data: {
      showStatsSection: true,
      yearsExperience: "12",
      patientsServed: "2,500",
      successRate: "97",
      doctorsCount: "6",
      visibility: {
        yearsExperience: true,
        patientsServed: true,
        successRate: true,
        doctorsCount: true,
      },
      pageBanner: {
        enabled: true,
        subtitle: "Healthcare home metrics @example.test",
      },
      editorNote: "preserve-unknown-meta",
    },
  };
}

function seedStatsAndServicesSections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    healthcareStatsLegacySection(),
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

describe("Stats feature component", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.stats = process.env.FEATURE_COMPONENT_STATS_ENABLED;
    envSnapshot.team = process.env.FEATURE_COMPONENT_TEAM_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_STATS_ENABLED: envSnapshot.stats,
      FEATURE_COMPONENT_TEAM_ENABLED: envSnapshot.team,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_COMPONENT_STATS_ENABLED = "false";
    process.env.FEATURE_COMPONENT_TEAM_ENABLED = "false";
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `stats_owner_${nonce()}`,
        email: `stats.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("FEATURE_COMPONENT_STATS_ENABLED=false", () => {
    it("omits Stats from owner and public component catalogs", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Stats).toBeUndefined();

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.body.data.config.components.Stats).toBeUndefined();
    });

    it("rejects add via public API and MCP with FEATURE_COMPONENT_STATS_DISABLED", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Stats", props: sampleStatsProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_STATS_DISABLED");

      const mcp = await request(mcpApp)
        .post("/api/mcp")
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "add_component",
            arguments: { siteId: String(site._id), type: "Stats", props: sampleStatsProps() },
          },
        });
      expect(JSON.stringify(parseMcpBody(mcp.body))).toContain("FEATURE_COMPONENT_STATS_DISABLED");
    });

    it("preserves healthcare stats legacy sections when the flag is off", async () => {
      const site = await createOwnerPortfolio({ sections: seedStatsAndServicesSections() });
      const statsSection = site.sections.find((s) => s.type === "stats");
      const statsSectionId = statsSection._id.toString();
      const writeKey = await issueWriteKey();

      expect(componentIdForBlockType("stats")).toBeNull();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      const ownerTypes = ownerListed.body.data.content.map((c) => c.type);
      expect(ownerTypes).toEqual(["Services"]);
      expect(ownerTypes).not.toContain("Stats");

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${statsSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleStatsProps({ yearsExperience: "99" }) });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const after = await Portfolio.findById(site._id).lean();
      const stored = after.sections.find((s) => s._id.toString() === statsSectionId);
      expect(stored.data.yearsExperience).toBe("12");
      expect(stored.data.pageBanner.subtitle).toBe("Healthcare home metrics @example.test");
      expect(stored.data.editorNote).toBe("preserve-unknown-meta");
    });

    it("does not enable Team when only Stats flag is off", async () => {
      process.env.FEATURE_COMPONENT_TEAM_ENABLED = "true";
      const site = await createOwnerPortfolio({ template: "agent" });
      const writeKey = await issueWriteKey();

      const statsAdd = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Stats", props: sampleStatsProps() });
      expect(statsAdd.body.error.code).toBe("FEATURE_COMPONENT_STATS_DISABLED");
    });
  });

  describe("FEATURE_COMPONENT_STATS_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_STATS_ENABLED = "true";
    });

    it("lists Stats in owner catalog", async () => {
      const site = await createOwnerPortfolio();
      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Stats).toMatchObject({
        label: "Statistics",
        metadata: { blockType: "stats" },
      });
    });

    it("rejects stat strings longer than 20 characters", () => {
      expect(() =>
        validateComponentProps("Stats", {
          yearsExperience: "x".repeat(21),
        })
      ).toThrow(/maximum length/i);
    });

    it("round-trips adapters and preserves unknown section meta", () => {
      const existing = {
        editorNote: "keep-me",
        pageBanner: { enabled: true, subtitle: "Legacy banner" },
        yearsExperience: "10",
      };
      const puck = sectionDataToPuckProps("Stats", existing);
      expect(puck.yearsExperience).toBe("10");
      expect(puck.visibility.doctorsCount).toBe(true);

      const roundTrip = puckPropsToSectionData(
        "Stats",
        {
          ...puck,
          yearsExperience: "11",
          showStatsSection: false,
        },
        "healthcare",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep-me");
      expect(roundTrip.pageBanner.subtitle).toBe("Legacy banner");
      expect(roundTrip.yearsExperience).toBe("11");
      expect(roundTrip.showStatsSection).toBe(false);
    });

    it("adds Stats via public API when enabled", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Stats", props: sampleStatsProps() });
      expect(added.status).toBe(201);
      expect(added.body.data.section.type).toBe("Stats");
      expect(added.body.data.section.blockType).toBe("stats");
    });
  });

  describe("feature-gated add matrix", () => {
    it("returns FEATURE_COMPONENT_STATS_DISABLED when env gate is off", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const res = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Stats", props: sampleStatsProps() });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("FEATURE_COMPONENT_STATS_DISABLED");
      expect(FEATURE_GATED_COMPONENTS.Stats.disabledCode).toBe("FEATURE_COMPONENT_STATS_DISABLED");
    });
  });
});