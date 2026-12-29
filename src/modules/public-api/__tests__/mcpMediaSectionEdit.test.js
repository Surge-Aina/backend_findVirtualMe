const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { resetPublicApiRateLimits } = require("../rateLimit");
const mediaSectionEditService = require("../mediaSectionEdit.service");
const {
  validateMediaSectionPatch,
  SectionDataValidationError,
} = require("../../portfolios/mediaSectionPatch");

const app = express();
app.use(express.json());
mountMcp(app);

const EVIL = "javascript:alert('synthetic')";
const FLAG = "FEATURE_MCP_MEDIA_SECTION_EDIT_ENABLED";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser() {
  const id = nonce();
  return User.create({
    username: `mcp_media_${id}`,
    email: `media.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

function mcpHeaders(secret) {
  return { Authorization: `Bearer ${secret}`, Accept: "application/json, text/event-stream" };
}

async function callTool(secret, name, args) {
  return request(app)
    .post("/api/mcp")
    .set(mcpHeaders(secret))
    .send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
}

function toolCallText(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  return String(root?.result?.content?.[0]?.text ?? "");
}

describe("MCP media section edit", () => {
  const flagSnapshot = process.env[FLAG];

  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env[FLAG] = "true";
    delete process.env.FEATURE_COMPONENTS_ENABLED;
  });

  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
  });

  it.each([
    ["unset", () => delete process.env[FLAG]],
    ["false", () => {
      process.env[FLAG] = "false";
    }],
    ["TRUE", () => {
      process.env[FLAG] = "TRUE";
    }],
  ])("parity: flag %s omits update_site_media_section from tools/list", async (_label, setFlag) => {
    setFlag();
    const user = await createUser();
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "MediaList" });
    const listed = await request(app)
      .post("/api/mcp")
      .set(mcpHeaders(key.secret))
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(JSON.stringify(listed.body)).not.toContain("update_site_media_section");
  });

  it("flag off: direct service call returns not_found and writes nothing", async () => {
    delete process.env[FLAG];
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `media-off-${nonce()}`,
      title: "Media Off",
      template: "agent",
      sections: [{ _id: sid, type: "blog", order: 0, data: { posts: [] } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Off" });

    await expect(
      mediaSectionEditService.updateSiteMediaSection({
        auth: { userId: user._id, key: { scopes: ["sites:write"] } },
        siteId: site._id.toString(),
        sectionId: sid.toString(),
        fields: { posts: [] },
      })
    ).rejects.toMatchObject({ code: "not_found" });
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();
    void key;
  });

  it("edits blog and gallery on draft and records a version without changing published row", async () => {
    const user = await createUser();
    const blogId = new mongoose.Types.ObjectId();
    const galleryId = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `media-${nonce()}`,
      title: "Media Site",
      template: "agent",
      visibility: "public",
      sections: [
        { _id: blogId, type: "blog", order: 0, data: { posts: [] } },
        { _id: galleryId, type: "gallery", order: 1, data: { items: [] } },
      ],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "MediaEdit" });

    const blogRes = await callTool(key.secret, "update_site_media_section", {
      siteId: site._id.toString(),
      sectionId: blogId.toString(),
      fields: {
        sectionTitle: "News",
        readMoreText: "Keep reading",
        posts: [
          {
            id: "p1",
            slug: "hello-world",
            title: "Hello",
            excerpt: "Short",
            content: "Body text",
            category: "Updates",
            publishDate: "2026-01-01",
            readTime: "3 min",
            image: "https://cdn.example.test/a.jpg",
            url: "/blog/hello-world",
          },
        ],
      },
    });
    const blogPayload = JSON.parse(toolCallText(blogRes));
    expect(blogPayload.versionNumber).toBeGreaterThan(0);
    expect(blogPayload.section.data.posts).toHaveLength(1);

    const galleryRes = await callTool(key.secret, "update_site_media_section", {
      siteId: site._id.toString(),
      sectionId: galleryId.toString(),
      fields: {
        sectionTitle: "Work",
        items: [{ title: "Kitchen", imageUrl: "https://cdn.example.test/k.jpg", category: "Remodel" }],
      },
    });
    expect(JSON.parse(toolCallText(galleryRes)).versionNumber).toBeGreaterThan(0);

    const published = await Portfolio.findById(site._id).lean();
    expect(published.sections.find((s) => s.type === "blog").data.posts || []).toHaveLength(0);
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeTruthy();
  });

  describe("mediaSectionPatch length boundaries", () => {
    function httpUrlOfLength(totalLen) {
      const base = "https://example.test/";
      expect(totalLen).toBeGreaterThanOrEqual(base.length);
      return base + "p".repeat(totalLen - base.length);
    }

    it("allows 512-char http(s) URLs and rejects longer URLs", () => {
      const ok = httpUrlOfLength(512);
      const out = validateMediaSectionPatch("blog", {
        posts: [{ title: "Post", image: ok, url: ok }],
      });
      expect(out.posts[0].image).toBe(ok);

      expect(() =>
        validateMediaSectionPatch("blog", {
          posts: [{ title: "Post", image: httpUrlOfLength(513) }],
        })
      ).toThrow(SectionDataValidationError);

      expect(() =>
        validateMediaSectionPatch("blog", {
          posts: [{ title: "Post", image: httpUrlOfLength(1525) }],
        })
      ).toThrow(SectionDataValidationError);
    });

    it("caps gallery beforeAfterCases description at 512 characters", () => {
      const text512 = "d".repeat(512);
      const text513 = "d".repeat(513);
      const out = validateMediaSectionPatch("gallery", {
        beforeAfterCases: [{ title: "Case", description: text512 }],
      });
      expect(out.beforeAfterCases[0].description).toHaveLength(512);

      expect(() =>
        validateMediaSectionPatch("gallery", {
          beforeAfterCases: [{ title: "Case", description: text513 }],
        })
      ).toThrow(SectionDataValidationError);

      const longContent = "c".repeat(4000);
      const blogOut = validateMediaSectionPatch("blog", {
        posts: [{ title: "T", content: longContent }],
      });
      expect(blogOut.posts[0].content).toHaveLength(4000);
    });
  });

  it("rejects unsafe input and other-owner section before draft write", async () => {
    const user = await createUser();
    const other = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `reject-${nonce()}`,
      title: "Reject",
      template: "handyman",
      sections: [{ _id: sid, type: "blog", order: 0, data: { posts: [] } }],
    });
    const otherSite = await Portfolio.create({
      owner: other._id,
      slug: `other-${nonce()}`,
      title: "Other",
      template: "handyman",
      sections: [{ _id: new mongoose.Types.ObjectId(), type: "blog", order: 0, data: {} }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Reject" });

    const badUrl = await callTool(key.secret, "update_site_media_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields: { posts: [{ title: "X", image: EVIL }] },
    });
    expect(JSON.parse(toolCallText(badUrl)).code).toBe("validation_error");

    const wrongOwner = await callTool(key.secret, "update_site_media_section", {
      siteId: otherSite._id.toString(),
      sectionId: otherSite.sections[0]._id.toString(),
      fields: { posts: [] },
    });
    expect(toolCallText(wrongOwner)).toBe("not_found");

    const servicesId = new mongoose.Types.ObjectId();
    await Portfolio.updateOne(
      { _id: site._id },
      { $push: { sections: { _id: servicesId, type: "services", order: 1, data: {} } } }
    );
    const wrongType = await callTool(key.secret, "update_site_media_section", {
      siteId: site._id.toString(),
      sectionId: servicesId.toString(),
      fields: { sectionTitle: "Nope" },
    });
    expect(JSON.parse(toolCallText(wrongType)).code).toBe("validation_error");

    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();
  });
});