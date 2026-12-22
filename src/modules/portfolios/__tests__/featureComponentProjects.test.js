const express = require("express");
const request = require("supertest");
const Portfolio = require("../models/Portfolio");
const PortfolioDraft = require("../models/PortfolioDraft");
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
    template: "dataScientist",
    title: "Projects Demo Site",
    visibility: "public",
    slug: `projects-${nonce()}`,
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

function sampleProjectsProps(overrides = {}) {
  return {
    sectionTitle: "Work @example.test",
    items: [
      {
        name: "Synthetic portfolio app",
        time: "2024",
        description: "Built for https://example.test demos only.",
        about: "Details for @example.test.",
        githubUrl: "https://github.example.test/org/repo",
        liveUrl: "https://demo.example.test/app",
        link: "https://example.test/projects/app",
      },
    ],
    ...overrides,
  };
}

function seedProjectsAndServicesSections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "projects",
      order: 1,
      data: {
        sectionTitle: "Legacy projects",
        items: [
          {
            name: "Legacy build",
            link: "javascript:legacy",
            githubUrl: "https://github.example.test/legacy",
          },
        ],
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

describe("Projects feature component", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.projects = process.env.FEATURE_COMPONENT_PROJECTS_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_PROJECTS_ENABLED: envSnapshot.projects,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_COMPONENT_PROJECTS_ENABLED = "false";
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `projects_owner_${nonce()}`,
        email: `projects.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("FEATURE_COMPONENT_PROJECTS_ENABLED=false", () => {
    it("omits Projects from owner and public component catalogs", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Projects).toBeUndefined();

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.body.data.config.components.Projects).toBeUndefined();
    });

    it("rejects add, update, remove, and reorder with FEATURE_COMPONENT_PROJECTS_DISABLED / not_a_component", async () => {
      const site = await createOwnerPortfolio({ sections: seedProjectsAndServicesSections() });
      const projectsSection = site.sections.find((s) => s.type === "projects");
      const projectsSectionId = projectsSection._id.toString();
      const servicesSectionId = site.sections.find((s) => s.type === "services")._id.toString();
      const writeKey = await issueWriteKey();

      expect(componentIdForBlockType("projects")).toBeNull();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Projects", props: sampleProjectsProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_PROJECTS_DISABLED");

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
            arguments: { siteId: String(site._id), type: "Projects", props: sampleProjectsProps() },
          },
        });
      expect(JSON.stringify(parseMcpBody(mcp.body))).toContain("FEATURE_COMPONENT_PROJECTS_DISABLED");

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${projectsSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleProjectsProps({ sectionTitle: "Hacked" }) });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const removed = await request(publicApp)
        .delete(`/api/public/v1/sites/${site._id}/components/${projectsSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`);
      expect(removed.status).toBe(400);

      const reordered = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components/reorder`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ sectionIds: [projectsSectionId, servicesSectionId] });
      expect(reordered.status).toBe(400);

      const after = await Portfolio.findById(site._id).lean();
      const stored = after.sections.find((s) => s._id.toString() === projectsSectionId);
      expect(stored.data.items[0].link).toBe("javascript:legacy");
      expect(stored.data.editorNote).toBe("preserve-unknown-meta");
    });
  });

  describe("FEATURE_COMPONENT_PROJECTS_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_PROJECTS_ENABLED = "true";
    });

    it("lists Projects in owner catalog", async () => {
      const site = await createOwnerPortfolio();
      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Projects).toMatchObject({
        label: "Projects",
        metadata: { blockType: "projects" },
      });
    });

    it("rejects javascript, data, and vbscript in project URL fields", () => {
      for (const bad of ["javascript:alert(1)", "data:text/html,evil", "vbscript:msgbox(1)"]) {
        expect(() =>
          validateComponentProps("Projects", {
            items: [{ name: "x", githubUrl: bad }],
          })
        ).toThrow(/http\(s\)|same-site path|must use http or https/i);

        expect(() =>
          validateComponentProps("Projects", {
            items: [{ name: "x", liveUrl: bad }],
          })
        ).toThrow(/http\(s\)|same-site path|must use http or https/i);

        expect(() =>
          validateComponentProps("Projects", {
            items: [{ name: "x", link: bad }],
          })
        ).toThrow(/http\(s\)|same-site path|must use http or https/i);
      }
    });

    it("accepts valid https links and round-trips adapters preserving unknown meta", () => {
      const validated = validateComponentProps("Projects", sampleProjectsProps());
      expect(validated.items[0].githubUrl).toBe("https://github.example.test/org/repo");
      expect(validated.items[0].liveUrl).toBe("https://demo.example.test/app");

      const existing = {
        editorNote: "keep-me",
        sectionTitle: "Old",
        items: [{ name: "Legacy", link: "https://example.test/legacy" }],
      };
      const puck = sectionDataToPuckProps("Projects", existing);
      const roundTrip = puckPropsToSectionData(
        "Projects",
        {
          ...puck,
          sectionTitle: "Updated @example.test",
          items: sampleProjectsProps().items,
        },
        "dataScientist",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep-me");
      expect(roundTrip.sectionTitle).toBe("Updated @example.test");
      expect(roundTrip.items[0].liveUrl).toBe("https://demo.example.test/app");
    });

    it("adds, updates, reorders, and removes via public API with drafts", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Projects", props: sampleProjectsProps() });
      expect(added.status).toBe(201);
      expect(added.body.data.section.type).toBe("Projects");
      expect(added.body.data.section.blockType).toBe("projects");

      const sectionId = added.body.data.section.sectionId;

      const updated = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${sectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({
          props: sampleProjectsProps({
            sectionTitle: "Updated projects @example.test",
          }),
        });
      expect(updated.status).toBe(200);

      const servicesAdd = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({
          type: "Services",
          props: { title: "Labs", items: [{ title: "Analysis", description: "Synthetic" }] },
        });
      expect(servicesAdd.status).toBe(201);

      const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const featureIds = draft.sections
        .filter((s) => s.type === "projects" || s.type === "services")
        .map((s) => s._id.toString());

      const reordered = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components/reorder`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ sectionIds: [...featureIds].reverse() });
      expect(reordered.status).toBe(200);

      const afterReorder = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const projectsSectionId = afterReorder.sections.find((s) => s.type === "projects")._id.toString();

      const removed = await request(publicApp)
        .delete(`/api/public/v1/sites/${site._id}/components/${projectsSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`);
      expect(removed.status).toBe(200);
    });
  });

  describe("feature-gated add matrix", () => {
    it("returns FEATURE_COMPONENT_PROJECTS_DISABLED when env gate is off", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const res = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Projects", props: sampleProjectsProps() });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("FEATURE_COMPONENT_PROJECTS_DISABLED");
      expect(FEATURE_GATED_COMPONENTS.Projects.disabledCode).toBe(
        "FEATURE_COMPONENT_PROJECTS_DISABLED"
      );
    });
  });
});