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
    title: "Blog Demo Site",
    visibility: "public",
    slug: `blog-${nonce()}`,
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

function sampleBlogProps(overrides = {}) {
  return {
    sectionTitle: "Articles",
    sectionSubtitle: "Updates for visitors at example.test.",
    readMoreText: "Read More",
    viewAllText: "View All Posts",
    posts: [
      {
        title: "Synthetic article",
        excerpt: "Fixture content for @example.test only.",
        image: "https://cdn.example.test/blog/hero.jpg",
      },
    ],
    ...overrides,
  };
}

function seedBlogAndServicesSections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "blog",
      order: 1,
      data: {
        ...sampleBlogProps(),
        pageBanner: { enabled: true, title: "Legacy banner", subtitle: "Kept in section.data" },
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

describe("Blog feature component", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.blog = process.env.FEATURE_COMPONENT_BLOG_ENABLED;
    envSnapshot.faq = process.env.FEATURE_COMPONENT_FAQ_ENABLED;
    envSnapshot.booking = process.env.FEATURE_COMPONENT_BOOKING_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_BLOG_ENABLED: envSnapshot.blog,
      FEATURE_COMPONENT_FAQ_ENABLED: envSnapshot.faq,
      FEATURE_COMPONENT_BOOKING_ENABLED: envSnapshot.booking,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_COMPONENT_BLOG_ENABLED = "false";
    process.env.FEATURE_COMPONENT_FAQ_ENABLED = "false";
    process.env.FEATURE_COMPONENT_BOOKING_ENABLED = "false";
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `blog_owner_${nonce()}`,
        email: `blog.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("FEATURE_COMPONENT_BLOG_ENABLED=false", () => {
    it("omits Blog from owner and public component catalogs", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.status).toBe(200);
      expect(ownerListed.body.config.components.Blog).toBeUndefined();

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.status).toBe(200);
      expect(publicListed.body.data.config.components.Blog).toBeUndefined();
    });

    it("rejects add via public API and MCP with FEATURE_COMPONENT_BLOG_DISABLED", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Blog", props: sampleBlogProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_BLOG_DISABLED");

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
            arguments: { siteId: String(site._id), type: "Blog", props: sampleBlogProps() },
          },
        });
      const mcpText = JSON.stringify(parseMcpBody(mcp.body));
      expect(mcpText).toContain("FEATURE_COMPONENT_BLOG_DISABLED");
    });

    it("treats stored blog sections like main when the flag is off", async () => {
      const site = await createOwnerPortfolio({ sections: seedBlogAndServicesSections() });
      const blogSection = site.sections.find((s) => s.type === "blog");
      const blogSectionId = blogSection._id.toString();
      const readKey = await issueReadKey();
      const writeKey = await issueWriteKey();

      expect(componentIdForBlockType("blog")).toBeNull();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      const ownerTypes = ownerListed.body.data.content.map((c) => c.type);
      expect(ownerTypes).toEqual(["Services"]);
      expect(ownerTypes).not.toContain("Blog");

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${blogSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleBlogProps({ sectionTitle: "Hacked title" }) });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const reorderBlogOnly = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components/reorder`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ sectionIds: [blogSectionId] });
      expect(reorderBlogOnly.status).toBe(400);

      const afterDelete = await Portfolio.findById(site._id).lean();
      expect(afterDelete.sections.some((s) => s._id.toString() === blogSectionId)).toBe(true);
    });

    it("does not change Faq or BookingRequest flag-off behavior", async () => {
      expect(componentIdForBlockType("faq")).toBeNull();
      expect(componentIdForBlockType("bookingRequest")).toBe("BookingRequest");

      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const faqAdd = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({
          type: "Faq",
          props: { sectionTitle: "Q", items: [{ question: "q", answer: "a" }] },
        });
      expect(faqAdd.body.error.code).toBe("FEATURE_COMPONENT_FAQ_DISABLED");

      const bookAdd = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({
          type: "BookingRequest",
          props: { sectionTitle: "Book", timezone: "America/New_York" },
        });
      expect(bookAdd.body.error.code).toBe("FEATURE_COMPONENT_BOOKING_DISABLED");
    });
  });

  describe("FEATURE_COMPONENT_BLOG_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_BLOG_ENABLED = "true";
    });

    it("lists Blog in owner catalog, public catalog, and MCP", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Blog).toMatchObject({
        label: "Blog / articles",
        metadata: { blockType: "blog" },
      });

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.body.data.config.components.Blog).toBeTruthy();

      const mcp = await request(mcpApp)
        .post("/api/mcp")
        .set("Authorization", `Bearer ${readKey.secret}`)
        .set("Accept", "application/json, text/event-stream")
        .send({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "list_components", arguments: { siteId: String(site._id) } },
        });
      expect(JSON.stringify(parseMcpBody(mcp.body))).toContain("Blog");
    });

    it("adds, updates, reorders, and removes via public API with drafts", async () => {
      const site = await createOwnerPortfolio({ template: "dataScientist" });
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Blog", props: sampleBlogProps({ sectionTitle: "DS Blog" }) });
      expect(added.status).toBe(201);
      expect(added.body.data.section.type).toBe("Blog");
      expect(added.body.data.section.blockType).toBe("blog");

      const sectionId = added.body.data.section.sectionId;
      const updated = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${sectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleBlogProps({ sectionTitle: "Updated @example.test" }) });
      expect(updated.status).toBe(200);

      const servicesAdd = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({
          type: "Services",
          props: { title: "Labs", items: [{ title: "Analysis", description: "Synthetic" }] },
        });
      expect(servicesAdd.status).toBe(201);

      const afterAdds = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const featureSectionIds = afterAdds.sections
        .filter((s) => s.type === "blog" || s.type === "services")
        .map((s) => s._id.toString());
      expect(featureSectionIds).toHaveLength(2);

      const reordered = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components/reorder`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ sectionIds: [...featureSectionIds].reverse() });
      expect(reordered.status).toBe(200);

      const afterReorder = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      const blogSectionId = afterReorder.sections.find((s) => s.type === "blog")._id.toString();

      const removed = await request(publicApp)
        .delete(`/api/public/v1/sites/${site._id}/components/${blogSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`);
      expect(removed.status).toBe(200);

      const afterDraft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
      expect(afterDraft.sections.filter((s) => s.type === "blog")).toHaveLength(0);
    });

    it("manages a pre-existing stored blog section when the flag is on", async () => {
      const site = await createOwnerPortfolio({ sections: seedBlogAndServicesSections() });
      const blogSectionId = site.sections.find((s) => s.type === "blog")._id.toString();
      const writeKey = await issueWriteKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.data.content.some((c) => c.type === "Blog")).toBe(true);

      const updated = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${blogSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleBlogProps({ sectionTitle: "Stored blog @example.test" }) });
      expect(updated.status).toBe(200);
      expect(updated.body.data.section.type).toBe("Blog");
    });

    it("rejects unsafe post image and link URLs and unknown props", () => {
      expect(() =>
        validateComponentProps("Blog", {
          posts: [{ title: "x", image: "javascript:alert(1)" }],
        })
      ).toThrow(/http\(s\)|same-site path|must use http or https/i);

      expect(() =>
        validateComponentProps("Blog", {
          posts: [{ title: "x", url: "data:text/html,bad" }],
        })
      ).toThrow(/http\(s\)|same-site path|must use http or https/i);

      const manyPosts = Array.from({ length: 25 }, (_, i) => ({ title: `Post ${i}` }));
      expect(() =>
        validateComponentProps("Blog", {
          posts: manyPosts,
        })
      ).toThrow(/exceeds 24 items/i);

      expect(() =>
        validateComponentProps("Blog", {
          ...sampleBlogProps(),
          extra: true,
        })
      ).toThrow(/Unknown prop/i);
    });

    it("accepts same-site paths and https URLs on post media fields", () => {
      const section = validateComponentProps("Blog", {
        posts: [
          {
            title: "Safe",
            image: "/media/blog-cover.jpg",
            url: "https://articles.example.test/post-1",
          },
        ],
      });
      expect(section.posts[0].image).toBe("/media/blog-cover.jpg");
      expect(section.posts[0].url).toBe("https://articles.example.test/post-1");
    });
  });

  describe("feature-gated add matrix", () => {
    it("add Blog returns 404 FEATURE_COMPONENT_BLOG_DISABLED when env gate is off", async () => {
      process.env.FEATURE_COMPONENT_BLOG_ENABLED = "false";
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const res = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Blog", props: sampleBlogProps() });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("FEATURE_COMPONENT_BLOG_DISABLED");
      expect(FEATURE_GATED_COMPONENTS.Blog.disabledCode).toBe("FEATURE_COMPONENT_BLOG_DISABLED");
    });
  });
});