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
  UNIFIED_SITE_TEMPLATES,
  FEATURE_GATED_COMPONENTS,
} = require("../models/componentRegistry");

const TEST_USER_ID = "507f1f77bcf86cd799439011";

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
    title: "FAQ Demo Site",
    visibility: "public",
    slug: `faq-${nonce()}`,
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

function sampleFaqProps(overrides = {}) {
  return {
    sectionTitle: "Questions",
    sectionIntro: "Answers for visitors at example.test.",
    items: [
      {
        question: "What is included?",
        answer: "Synthetic answer for @example.test fixtures only.",
      },
    ],
    ...overrides,
  };
}

/** Agent sites may already persist legacy `faq` sections before the feature flag is enabled. */
function seedFaqAndServicesSections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "faq",
      order: 1,
      data: sampleFaqProps(),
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

describe("Faq feature component", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.faq = process.env.FEATURE_COMPONENT_FAQ_ENABLED;
    envSnapshot.booking = process.env.FEATURE_COMPONENT_BOOKING_ENABLED;
  });

  afterAll(() => {
    for (const [key, val] of Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_FAQ_ENABLED: envSnapshot.faq,
      FEATURE_COMPONENT_BOOKING_ENABLED: envSnapshot.booking,
    })) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `faq_owner_${nonce()}`,
        email: `faq.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("FEATURE_COMPONENT_FAQ_ENABLED=false", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_FAQ_ENABLED = "false";
      process.env.FEATURE_COMPONENT_BOOKING_ENABLED = "false";
    });

    it("omits Faq from owner and public component catalogs", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.status).toBe(200);
      expect(ownerListed.body.config.components.Faq).toBeUndefined();

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.status).toBe(200);
      expect(publicListed.body.data.config.components.Faq).toBeUndefined();
    });

    it("hides Faq from MCP list_components", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();
      const mcp = await request(mcpApp)
        .post("/api/mcp")
        .set("Authorization", `Bearer ${readKey.secret}`)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "list_components", arguments: { siteId: String(site._id) } },
        });
      expect(mcp.status).toBe(200);
      expect(JSON.stringify(parseMcpBody(mcp.body))).not.toMatch(/\bFaq\b/);
    });

    it("rejects add via public API and MCP with FEATURE_COMPONENT_FAQ_DISABLED", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Faq", props: sampleFaqProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_FAQ_DISABLED");

      const mcpAdd = await request(mcpApp)
        .post("/api/mcp")
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "add_component",
            arguments: { siteId: String(site._id), type: "Faq", props: sampleFaqProps() },
          },
        });
      const mcpText = JSON.stringify(parseMcpBody(mcpAdd.body));
      expect(mcpText).toContain("FEATURE_COMPONENT_FAQ_DISABLED");
    });

    it("rejects legacy faq alias on add when flag is off", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "faq", props: sampleFaqProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_FAQ_DISABLED");
    });

    it("treats stored faq sections like main when the flag is off", async () => {
      const site = await createOwnerPortfolio({ sections: seedFaqAndServicesSections() });
      const faqSection = site.sections.find((s) => s.type === "faq");
      const faqSectionId = faqSection._id.toString();
      const readKey = await issueReadKey();
      const writeKey = await issueWriteKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.status).toBe(200);
      expect(ownerListed.body.config.components.Faq).toBeUndefined();
      const ownerTypes = ownerListed.body.data.content.map((c) => c.type);
      expect(ownerTypes).toEqual(["Services"]);
      expect(ownerTypes).not.toContain("Faq");

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.status).toBe(200);
      const publicTypes = publicListed.body.data.data.content.map((c) => c.type);
      expect(publicTypes).toEqual(["Services"]);

      const deleted = await request(publicApp)
        .delete(`/api/public/v1/sites/${site._id}/components/${faqSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`);
      expect(deleted.status).toBe(400);
      expect(deleted.body.error.code).toBe("not_a_component");

      const afterDelete = await Portfolio.findById(site._id).lean();
      expect(afterDelete.sections.some((s) => s._id.toString() === faqSectionId)).toBe(true);

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${faqSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleFaqProps({ sectionTitle: "Hacked title" }) });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const servicesSectionId = site.sections.find((s) => s.type === "services")._id.toString();
      const reorderFaqOnly = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components/reorder`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ sectionIds: [faqSectionId] });
      expect(reorderFaqOnly.status).toBe(400);

      const reorderServices = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components/reorder`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ sectionIds: [servicesSectionId] });
      expect(reorderServices.status).toBe(200);
    });
  });

  describe("feature-gated component flag-off matrix", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_FAQ_ENABLED = "false";
      process.env.FEATURE_COMPONENT_BOOKING_ENABLED = "false";
    });

    it.each([
      ["Faq", "FEATURE_COMPONENT_FAQ_ENABLED", "FEATURE_COMPONENT_FAQ_DISABLED"],
      ["BookingRequest", "FEATURE_COMPONENT_BOOKING_ENABLED", "FEATURE_COMPONENT_BOOKING_DISABLED"],
    ])(
      "add %s returns 404 %s when env gate is off",
      async (componentType, _envKey, expectedCode) => {
        const site = await createOwnerPortfolio();
        const writeKey = await issueWriteKey();
        const props =
          componentType === "Faq"
            ? sampleFaqProps()
            : { sectionTitle: "Book", timezone: "America/New_York" };

        const res = await request(publicApp)
          .post(`/api/public/v1/sites/${site._id}/components`)
          .set("Authorization", `Bearer ${writeKey.secret}`)
          .send({ type: componentType, props });

        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe(expectedCode);
        expect(FEATURE_GATED_COMPONENTS[componentType].disabledCode).toBe(expectedCode);
      }
    );
  });

  describe("FEATURE_COMPONENT_FAQ_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_FAQ_ENABLED = "true";
    });

    it("manages a pre-existing stored faq section when the flag is on", async () => {
      const site = await createOwnerPortfolio({ sections: seedFaqAndServicesSections() });
      const faqSectionId = site.sections.find((s) => s.type === "faq")._id.toString();
      const writeKey = await issueWriteKey();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.data.content.some((c) => c.type === "Faq")).toBe(true);

      const updated = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${faqSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({
          props: sampleFaqProps({ sectionTitle: "Updated stored FAQ @example.test" }),
        });
      expect(updated.status).toBe(200);
      expect(updated.body.data.section.type).toBe("Faq");

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.body.data.data.content.some((c) => c.type === "Faq")).toBe(true);

      const removed = await request(publicApp)
        .delete(`/api/public/v1/sites/${site._id}/components/${faqSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`);
      expect(removed.status).toBe(200);
    });

    it("lists Faq in owner catalog, public catalog, and MCP list_components", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Faq).toMatchObject({
        label: "FAQ",
        metadata: { blockType: "faq" },
      });

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.body.data.config.components.Faq).toBeTruthy();

      const mcp = await request(mcpApp)
        .post("/api/mcp")
        .set("Authorization", `Bearer ${readKey.secret}`)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "list_components", arguments: { siteId: String(site._id) } },
        });
      expect(JSON.stringify(parseMcpBody(mcp.body))).toContain("Faq");
    });

    it.each(UNIFIED_SITE_TEMPLATES)(
      "supports add, update, remove, and reorder on %s template drafts",
      async (template) => {
        const site = await createOwnerPortfolio({ template });
        const writeKey = await issueWriteKey();

        const added = await request(publicApp)
          .post(`/api/public/v1/sites/${site._id}/components`)
          .set("Authorization", `Bearer ${writeKey.secret}`)
          .send({ type: "Faq", props: sampleFaqProps({ sectionTitle: `${template} FAQ` }) });
        expect(added.status).toBe(201);
        expect(added.body.data.section.blockType).toBe("faq");
        expect(added.body.data.section.type).toBe("Faq");
        const sectionId = added.body.data.section.sectionId;

        const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
        const faqSection = draft.sections.find((s) => s.type === "faq");
        expect(faqSection.data.sectionTitle).toBe(`${template} FAQ`);
        expect(faqSection.data.items[0].question).toBe("What is included?");

        const updated = await request(publicApp)
          .patch(`/api/public/v1/sites/${site._id}/components/${sectionId}`)
          .set("Authorization", `Bearer ${writeKey.secret}`)
          .send({
            props: sampleFaqProps({
              sectionTitle: `${template} FAQ updated`,
              items: [
                {
                  question: "Updated?",
                  answer: "Updated answer for @example.test.",
                },
              ],
            }),
          });
        expect(updated.status).toBe(200);

        const servicesAdd = await request(publicApp)
          .post(`/api/public/v1/sites/${site._id}/components`)
          .set("Authorization", `Bearer ${writeKey.secret}`)
          .send({
            type: "Services",
            props: { title: "Extra", items: [{ title: "One", description: "" }] },
          });
        expect(servicesAdd.status).toBe(201);

        const afterAdds = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
        const featureSectionIds = afterAdds.sections
          .filter((s) => s.type === "faq" || s.type === "services")
          .map((s) => s._id.toString());
        expect(featureSectionIds).toHaveLength(2);

        const reordered = await request(publicApp)
          .post(`/api/public/v1/sites/${site._id}/components/reorder`)
          .set("Authorization", `Bearer ${writeKey.secret}`)
          .send({ sectionIds: [...featureSectionIds].reverse() });
        expect(reordered.status).toBe(200);

        const faqId = afterAdds.sections.find((s) => s.type === "faq")._id.toString();
        const removed = await request(publicApp)
          .delete(`/api/public/v1/sites/${site._id}/components/${faqId}`)
          .set("Authorization", `Bearer ${writeKey.secret}`);
        expect(removed.status).toBe(200);

        const afterDraft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
        expect(afterDraft.sections.some((s) => s._id.toString() === sectionId)).toBe(false);
      }
    );

    it("validates maxLength, item count, and unknown props", async () => {
      process.env.FEATURE_COMPONENT_FAQ_ENABLED = "true";

      expect(() =>
        validateComponentProps("Faq", {
          sectionTitle: "x".repeat(121),
          items: [],
        })
      ).toThrow(/exceeds maximum length/i);

      expect(() =>
        validateComponentProps("Faq", {
          sectionIntro: "y".repeat(501),
          items: [],
        })
      ).toThrow(/exceeds maximum length/i);

      const manyItems = Array.from({ length: 31 }, (_, i) => ({
        question: `Q${i}@example.test`,
        answer: `A${i}`,
      }));
      expect(() =>
        validateComponentProps("Faq", {
          items: manyItems,
        })
      ).toThrow(/exceeds 30 items/i);

      expect(() =>
        validateComponentProps("Faq", {
          items: [{ question: "q".repeat(301), answer: "ok" }],
        })
      ).toThrow(/exceeds maximum length/i);

      expect(() =>
        validateComponentProps("Faq", {
          items: [{ question: "ok", answer: "a".repeat(2001) }],
        })
      ).toThrow(/exceeds maximum length/i);

      expect(() =>
        validateComponentProps("Faq", {
          ...sampleFaqProps(),
          secretField: "nope",
        })
      ).toThrow(/Unknown prop/i);

      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const bad = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({
          type: "Faq",
          props: { ...sampleFaqProps(), hackerProp: true },
        });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe("invalid_component_config");
    });
  });
});