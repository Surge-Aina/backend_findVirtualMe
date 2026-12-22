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

const TEST_USER_ID = "507f1f77bcf86cd799439013";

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
    template: "agent",
    title: "Team Demo Site",
    visibility: "public",
    slug: `team-${nonce()}`,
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

function sampleTeamProps(overrides = {}) {
  return {
    sectionTitle: "Team @example.test",
    sectionIntro: "Synthetic roster only.",
    items: [
      {
        name: "Alex Example",
        role: "Lead",
        bio: "Bio for @example.test.",
        imageUrl: "https://cdn.example.test/team/alex.jpg",
        profileUrl: "https://profiles.example.test/alex",
      },
    ],
    ...overrides,
  };
}

function seedTeamAndServicesSections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "team",
      order: 1,
      data: {
        ...sampleTeamProps({
          items: [{ name: "Legacy Member", profileUrl: "javascript:legacy" }],
        }),
        editorNote: "preserve-unknown-meta",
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

describe("Team feature component", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.team = process.env.FEATURE_COMPONENT_TEAM_ENABLED;
    envSnapshot.stats = process.env.FEATURE_COMPONENT_STATS_ENABLED;
    envSnapshot.blog = process.env.FEATURE_COMPONENT_BLOG_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_TEAM_ENABLED: envSnapshot.team,
      FEATURE_COMPONENT_STATS_ENABLED: envSnapshot.stats,
      FEATURE_COMPONENT_BLOG_ENABLED: envSnapshot.blog,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_COMPONENT_TEAM_ENABLED = "false";
    process.env.FEATURE_COMPONENT_STATS_ENABLED = "false";
    process.env.FEATURE_COMPONENT_BLOG_ENABLED = "false";
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `team_owner_${nonce()}`,
        email: `team.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("FEATURE_COMPONENT_TEAM_ENABLED=false", () => {
    it("omits Team from owner and public component catalogs", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Team).toBeUndefined();

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.body.data.config.components.Team).toBeUndefined();
    });

    it("rejects add via public API and MCP with FEATURE_COMPONENT_TEAM_DISABLED", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Team", props: sampleTeamProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_TEAM_DISABLED");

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
            arguments: { siteId: String(site._id), type: "Team", props: sampleTeamProps() },
          },
        });
      expect(JSON.stringify(parseMcpBody(mcp.body))).toContain("FEATURE_COMPONENT_TEAM_DISABLED");
    });

    it("treats stored team sections like legacy when the flag is off", async () => {
      const site = await createOwnerPortfolio({ sections: seedTeamAndServicesSections() });
      const teamSection = site.sections.find((s) => s.type === "team");
      const teamSectionId = teamSection._id.toString();
      const writeKey = await issueWriteKey();

      expect(componentIdForBlockType("team")).toBeNull();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      const ownerTypes = ownerListed.body.data.content.map((c) => c.type);
      expect(ownerTypes).toEqual(["Services"]);
      expect(ownerTypes).not.toContain("Team");

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${teamSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleTeamProps({ sectionTitle: "Hacked title" }) });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const after = await Portfolio.findById(site._id).lean();
      const stored = after.sections.find((s) => s._id.toString() === teamSectionId);
      expect(stored.data.items[0].profileUrl).toBe("javascript:legacy");
      expect(stored.data.editorNote).toBe("preserve-unknown-meta");
    });

    it("does not enable Stats when only Team flag is off", async () => {
      process.env.FEATURE_COMPONENT_STATS_ENABLED = "true";
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const teamAdd = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Team", props: sampleTeamProps() });
      expect(teamAdd.body.error.code).toBe("FEATURE_COMPONENT_TEAM_DISABLED");
    });
  });

  describe("FEATURE_COMPONENT_TEAM_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_TEAM_ENABLED = "true";
    });

    it("lists Team in owner catalog", async () => {
      const site = await createOwnerPortfolio();
      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Team).toMatchObject({
        label: "Team",
        metadata: { blockType: "team" },
      });
    });

    it("rejects javascript URLs and too many items", () => {
      expect(() =>
        validateComponentProps("Team", {
          items: [{ name: "x", imageUrl: "javascript:alert(1)" }],
        })
      ).toThrow(/http\(s\)|same-site path|must use http or https/i);

      expect(() =>
        validateComponentProps("Team", {
          items: [{ name: "x", profileUrl: "data:text/html,bad" }],
        })
      ).toThrow(/http\(s\)|same-site path|must use http or https/i);

      const many = Array.from({ length: 25 }, (_, i) => ({ name: `Member ${i}` }));
      expect(() => validateComponentProps("Team", { items: many })).toThrow(/exceeds 24 items/i);
    });

    it("round-trips adapters and preserves unknown section meta", () => {
      const existing = {
        editorNote: "keep-me",
        sectionTitle: "Roster",
        items: [{ name: "Legacy", role: "Founder" }],
      };
      const puck = sectionDataToPuckProps("Team", existing);
      expect(puck.items[0].name).toBe("Legacy");

      const roundTrip = puckPropsToSectionData(
        "Team",
        {
          ...puck,
          sectionIntro: "Updated intro",
          items: [{ name: "Legacy", role: "CEO", imageUrl: "https://cdn.example.test/a.jpg" }],
        },
        "agent",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep-me");
      expect(roundTrip.sectionIntro).toBe("Updated intro");
      expect(roundTrip.items[0].role).toBe("CEO");
    });

    it("adds Team via public API when enabled", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Team", props: sampleTeamProps() });
      expect(added.status).toBe(201);
      expect(added.body.data.section.type).toBe("Team");
      expect(added.body.data.section.blockType).toBe("team");
    });
  });

  describe("feature-gated add matrix", () => {
    it("returns FEATURE_COMPONENT_TEAM_DISABLED when env gate is off", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const res = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Team", props: sampleTeamProps() });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("FEATURE_COMPONENT_TEAM_DISABLED");
      expect(FEATURE_GATED_COMPONENTS.Team.disabledCode).toBe("FEATURE_COMPONENT_TEAM_DISABLED");
    });
  });
});