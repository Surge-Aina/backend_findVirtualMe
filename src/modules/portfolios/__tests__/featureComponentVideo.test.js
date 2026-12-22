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
const { isComponentVideoEnabled } = require("../../../shared/config/featureComponentVideo");

const TEST_USER_ID = "507f1f77bcf86cd799439012";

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

const YT_ID = "dQw4w9WgXcQ";
const CANON_YT = `https://www.youtube-nocookie.com/embed/${YT_ID}`;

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
    title: "Video Demo Site",
    visibility: "public",
    slug: `video-${nonce()}`,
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

function sampleVideoProps(overrides = {}) {
  return {
    sectionTitle: "Featured video",
    title: "Synthetic clip",
    description: "Fixture for @example.test only.",
    provider: "youtube",
    embedUrl: `https://www.youtube.com/watch?v=${YT_ID}`,
    videoUrl: "",
    posterImageUrl: "https://cdn.example.test/poster.jpg",
    ...overrides,
  };
}

function seedVideoAndServicesSections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "videoEmbed",
      order: 1,
      data: {
        ...sampleVideoProps({ embedUrl: "https://legacy.example.test/embed/unchanged" }),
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

describe("VideoEmbed feature component", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.video = process.env.FEATURE_COMPONENT_VIDEO_ENABLED;
    envSnapshot.blog = process.env.FEATURE_COMPONENT_BLOG_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_VIDEO_ENABLED: envSnapshot.video,
      FEATURE_COMPONENT_BLOG_ENABLED: envSnapshot.blog,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.FEATURE_COMPONENT_VIDEO_ENABLED = "false";
    process.env.FEATURE_COMPONENT_BLOG_ENABLED = "false";
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `video_owner_${nonce()}`,
        email: `video.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("FEATURE_COMPONENT_VIDEO_ENABLED is not exactly true", () => {
    it.each([
      ["unset", undefined],
      ["false string", "false"],
      ["TRUE uppercase", "TRUE"],
      ["numeric one", "1"],
    ])("keeps VideoEmbed out of the catalog when env is %s", async (_label, value) => {
      if (value === undefined) delete process.env.FEATURE_COMPONENT_VIDEO_ENABLED;
      else process.env.FEATURE_COMPONENT_VIDEO_ENABLED = value;
      expect(isComponentVideoEnabled(process.env)).toBe(false);

      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.status).toBe(200);
      expect(ownerListed.body.config.components.VideoEmbed).toBeUndefined();

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.status).toBe(200);
      expect(publicListed.body.data.config.components.VideoEmbed).toBeUndefined();
    });

    it("rejects add via public API and MCP with FEATURE_COMPONENT_VIDEO_DISABLED", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "VideoEmbed", props: sampleVideoProps() });
      expect(added.status).toBe(404);
      expect(added.body.error.code).toBe("FEATURE_COMPONENT_VIDEO_DISABLED");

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
            arguments: { siteId: String(site._id), type: "VideoEmbed", props: sampleVideoProps() },
          },
        });
      const mcpText = JSON.stringify(parseMcpBody(mcp.body));
      expect(mcpText).toContain("FEATURE_COMPONENT_VIDEO_DISABLED");
    });

    it("treats stored videoEmbed sections like legacy when the flag is off", async () => {
      const site = await createOwnerPortfolio({ sections: seedVideoAndServicesSections() });
      const videoSection = site.sections.find((s) => s.type === "videoEmbed");
      const videoSectionId = videoSection._id.toString();
      const writeKey = await issueWriteKey();

      expect(componentIdForBlockType("videoEmbed")).toBeNull();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      const ownerTypes = ownerListed.body.data.content.map((c) => c.type);
      expect(ownerTypes).toEqual(["Services"]);
      expect(ownerTypes).not.toContain("VideoEmbed");

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${videoSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleVideoProps({ sectionTitle: "Hacked title" }) });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const after = await Portfolio.findById(site._id).lean();
      const stored = after.sections.find((s) => s._id.toString() === videoSectionId);
      expect(stored.data.embedUrl).toBe("https://legacy.example.test/embed/unchanged");
      expect(stored.data.editorNote).toBe("preserve-unknown-meta");
    });

  });

  describe("FEATURE_COMPONENT_VIDEO_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_COMPONENT_VIDEO_ENABLED = "true";
    });

    it("lists VideoEmbed in owner and public catalogs", async () => {
      const site = await createOwnerPortfolio();
      const readKey = await issueReadKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.VideoEmbed).toMatchObject({
        label: "Featured video",
        metadata: { blockType: "videoEmbed" },
      });

      const publicListed = await request(publicApp)
        .get(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${readKey.secret}`);
      expect(publicListed.body.data.config.components.VideoEmbed).toBeTruthy();
    });

    it("normalizes allowed YouTube, Vimeo, and Loom embed URLs", () => {
      const watch = validateComponentProps("VideoEmbed", {
        embedUrl: `https://www.youtube.com/watch?v=${YT_ID}`,
      });
      expect(watch.embedUrl).toBe(CANON_YT);

      const short = validateComponentProps("VideoEmbed", {
        embedUrl: `https://youtu.be/${YT_ID}`,
      });
      expect(short.embedUrl).toBe(CANON_YT);

      const embed = validateComponentProps("VideoEmbed", {
        embedUrl: `https://www.youtube.com/embed/${YT_ID}`,
      });
      expect(embed.embedUrl).toBe(CANON_YT);

      const shorts = validateComponentProps("VideoEmbed", {
        embedUrl: `https://www.youtube.com/shorts/${YT_ID}`,
      });
      expect(shorts.embedUrl).toBe(CANON_YT);

      const vimeo = validateComponentProps("VideoEmbed", {
        embedUrl: "https://vimeo.com/123456789",
      });
      expect(vimeo.embedUrl).toBe("https://player.vimeo.com/video/123456789");

      const loom = validateComponentProps("VideoEmbed", {
        embedUrl: "https://www.loom.com/share/AbCdEf12",
      });
      expect(loom.embedUrl).toBe("https://www.loom.com/embed/AbCdEf12");
    });

    it("rejects disallowed embed hosts and unsafe schemes", () => {
      const cases = [
        "https://evil.example.test/video",
        "https://youtube.com.evil.test/watch?v=abc",
        `http://www.youtube.com/watch?v=${YT_ID}`,
        "javascript:alert(1)",
        "data:text/html,bad",
      ];
      for (const embedUrl of cases) {
        expect(() => validateComponentProps("VideoEmbed", { embedUrl })).toThrow(/invalid|https|allowed/i);
      }
    });

    it("rejects javascript and data URLs on videoUrl and posterImageUrl", () => {
      expect(() =>
        validateComponentProps("VideoEmbed", { videoUrl: "javascript:alert(1)" })
      ).toThrow(/http or https/i);
      expect(() =>
        validateComponentProps("VideoEmbed", { posterImageUrl: "data:image/png;base64,aaaa" })
      ).toThrow(/http or https/i);
    });

    it("round-trips adapters and preserves unknown section meta", () => {
      const existing = {
        editorNote: "keep-me",
        embedUrl: CANON_YT,
        title: "Old title",
      };
      const puck = sectionDataToPuckProps("VideoEmbed", existing);
      expect(puck.title).toBe("Old title");

      const roundTrip = puckPropsToSectionData(
        "VideoEmbed",
        {
          ...puck,
          title: "Updated title",
          description: "New copy",
        },
        "healthcare",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep-me");
      expect(roundTrip.title).toBe("Updated title");
      expect(roundTrip.description).toBe("New copy");
    });

    it("adds VideoEmbed via public API when enabled", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();

      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "VideoEmbed", props: sampleVideoProps() });
      expect(added.status).toBe(201);
      expect(added.body.data.section.type).toBe("VideoEmbed");
      expect(added.body.data.section.blockType).toBe("videoEmbed");
      expect(added.body.data.section.props.embedUrl).toBe(CANON_YT);
    });
  });

  describe("feature-gated add matrix", () => {
    it("returns FEATURE_COMPONENT_VIDEO_DISABLED when env gate is off", async () => {
      process.env.FEATURE_COMPONENT_VIDEO_ENABLED = "false";
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const res = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "VideoEmbed", props: sampleVideoProps() });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe("FEATURE_COMPONENT_VIDEO_DISABLED");
      expect(FEATURE_GATED_COMPONENTS.VideoEmbed.disabledCode).toBe("FEATURE_COMPONENT_VIDEO_DISABLED");
    });
  });
});