const express = require("express");
const request = require("supertest");
const Portfolio = require("../models/Portfolio");
const PortfolioVersion = require("../models/PortfolioVersion");
const User = require("../../../shared/models/User");
const { createKey } = require("../../public-api/apiKey.service");
const { mountPublicApi } = require("../../public-api/mount");
const { mountMcp } = require("../../public-api/mcp");
const { comparePortfolioSnapshots } = require("../versionDiff.service");
const portfolioDraftService = require("../portfolioDraft.service");

const TEST_USER_ID = "507f1f77bcf86cd799439011";

jest.mock("../../../shared/middleware/auth", () => (req, _res, next) => {
  const id = req.headers["x-test-user-id"] || TEST_USER_ID;
  req.user = { _id: id, id, email: "owner@example.test" };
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

async function createTestUser() {
  return User.create({
    username: `vd_${nonce()}`,
    email: `vd.${nonce()}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${nonce()}`,
    practiceId: `pid_${nonce()}`,
    role: "customer",
    name: "VD User",
  });
}

async function createPortfolio(ownerId, overrides = {}) {
  return Portfolio.create({
    owner: ownerId,
    template: "agent",
    title: "Version Site",
    visibility: "public",
    slug: `ver-${nonce()}`,
    sections: [{ type: "summary", order: 0, data: { name: "Alex" } }],
    ...overrides,
  });
}

async function seedVersionSnapshot(portfolio, snapshotOverrides = {}) {
  const snapshot = portfolioDraftService.extractSnapshotFromDoc({
    ...portfolio.toObject(),
    ...snapshotOverrides,
  });
  await portfolioDraftService.insertVersionRecord(
    portfolio._id,
    portfolio.owner,
    { source: "owner" },
    snapshot
  );
}

describe("versionDiff.service (pure)", () => {
  const baseSections = [
    { _id: "aaa", type: "summary", order: 0, data: { name: "A" } },
    { _id: "bbb", type: "about", order: 1, data: { body: "Hi" } },
  ];

  it("reports no changes for identical snapshots", () => {
    const snap = { title: "T", sections: baseSections };
    const diff = comparePortfolioSnapshots(snap, snap, {
      siteId: "507f1f77bcf86cd799439099",
      from: { ref: "1" },
      to: { ref: "draft" },
    });
    expect(diff.summary).toEqual({ added: 0, removed: 0, moved: 0, changed: 0 });
    expect(diff.changes).toHaveLength(0);
  });

  it("detects section add, remove, move, and nested field edits", () => {
    const from = {
      title: "Old",
      sections: baseSections,
    };
    const to = {
      title: "New",
      sections: [
        { _id: "bbb", type: "about", order: 0, data: { body: "Changed" } },
        { _id: "aaa", type: "summary", order: 1, data: { name: "A" } },
        { _id: "ccc", type: "contact", order: 2, data: { email: "a@example.test" } },
      ],
    };
    const diff = comparePortfolioSnapshots(from, to);
    expect(diff.summary.added).toBe(1);
    expect(diff.summary.removed).toBe(0);
    expect(diff.summary.moved).toBeGreaterThanOrEqual(1);
    expect(diff.summary.changed).toBeGreaterThanOrEqual(2);
    expect(diff.changes.some((c) => c.kind === "added" && c.sectionType === "contact")).toBe(true);
    expect(diff.changes.some((c) => c.path === "settings.title")).toBe(true);
    expect(diff.changes.some((c) => c.path.startsWith("sections.data") && c.after === "Changed")).toBe(
      true
    );
  });

  it("strips forbidden keys from diff payloads", () => {
    const from = { title: "A", sections: [], owner: "secret", password: "x" };
    const to = { title: "B", sections: [], owner: "other" };
    const diff = comparePortfolioSnapshots(from, to);
    const blob = JSON.stringify(diff);
    expect(blob).not.toContain("secret");
    expect(blob).not.toContain('"password"');
  });

  it("aligns version sections without _id to draft/published sections that keep _id", () => {
    const from = {
      title: "Same",
      sections: [
        { type: "summary", order: 0, data: { name: "A" } },
        { type: "about", order: 1, data: { body: "B" } },
      ],
    };
    const to = {
      title: "Same",
      sections: [
        { _id: "507f1f77bcf86cd799439011", type: "summary", order: 0, data: { name: "A" } },
        { _id: "507f1f77bcf86cd799439012", type: "about", order: 1, data: { body: "B" } },
      ],
    };
    const diff = comparePortfolioSnapshots(from, to);
    expect(diff.summary).toEqual({ added: 0, removed: 0, moved: 0, changed: 0 });
  });

  it("reports reorder between saved versions without false add/remove", () => {
    const sections = [
      { type: "summary", order: 0, data: { name: "A" } },
      { type: "about", order: 1, data: { body: "B" } },
    ];
    const from = { title: "T", sections };
    const to = {
      title: "T",
      sections: [
        { type: "about", order: 0, data: { body: "B" } },
        { type: "summary", order: 1, data: { name: "A" } },
      ],
    };
    const diff = comparePortfolioSnapshots(from, to);
    expect(diff.summary).toEqual({ added: 0, removed: 0, moved: 2, changed: 0 });
  });

  it("does not flag empty object settings as changed", () => {
    const from = { title: "T", sections: [] };
    const to = {
      title: "T",
      themeTokens: {},
      pageBannerDefaults: null,
      sections: [],
    };
    const diff = comparePortfolioSnapshots(from, to);
    expect(diff.summary).toEqual({ added: 0, removed: 0, moved: 0, changed: 0 });
  });
});

describe("version diff feature flag and routes", () => {
  const saved = {
    versionDiff: process.env.FEATURE_VERSION_DIFF_ENABLED,
    drafts: process.env.SITE_DRAFTS_ENABLED,
    mcpTools: process.env.MCP_SITE_TOOLS_ENABLED,
    components: process.env.FEATURE_COMPONENTS_ENABLED,
  };

  beforeEach(() => {
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    delete process.env.FEATURE_VERSION_DIFF_ENABLED;
    delete process.env.FEATURE_COMPONENTS_ENABLED;
    delete process.env.ACCOUNT_TEAMS_ENABLED;
  });

  afterAll(() => {
    for (const [key, envKey] of [
      ["versionDiff", "FEATURE_VERSION_DIFF_ENABLED"],
      ["drafts", "SITE_DRAFTS_ENABLED"],
      ["mcpTools", "MCP_SITE_TOOLS_ENABLED"],
      ["components", "FEATURE_COMPONENTS_ENABLED"],
    ]) {
      if (saved[key] === undefined) delete process.env[envKey];
      else process.env[envKey] = saved[key];
    }
  });

  describe("FEATURE_VERSION_DIFF_ENABLED=false", () => {
    it("returns FEATURE_VERSION_DIFF_DISABLED on owner diff, public version routes, and omits MCP tools", async () => {
      const user = await createTestUser();
      const portfolio = await createPortfolio(user._id);
      await seedVersionSnapshot(portfolio);

      const ownerDiff = await request(ownerApp)
        .get(`/api/portfolios/${portfolio._id}/versions/1/diff`)
        .set("x-test-user-id", String(user._id));
      expect(ownerDiff.status).toBe(404);
      expect(ownerDiff.body.code).toBe("FEATURE_VERSION_DIFF_DISABLED");

      const key = await createKey({
        userId: user._id,
        scopes: ["sites:read"],
        name: "VD",
      });

      for (const path of [
        `/api/public/v1/sites/${portfolio._id}/versions`,
        `/api/public/v1/sites/${portfolio._id}/versions/1`,
        `/api/public/v1/sites/${portfolio._id}/versions/1/diff`,
      ]) {
        const res = await request(publicApp).get(path).set("Authorization", `Bearer ${key.secret}`);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe("FEATURE_VERSION_DIFF_DISABLED");
      }

      const listed = await request(mcpApp)
        .post("/api/mcp")
        .set("Authorization", `Bearer ${key.secret}`)
        .set("Accept", "application/json, text/event-stream")
        .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      const toolsText = JSON.stringify(listed.body);
      expect(toolsText).not.toContain("get_version");
      expect(toolsText).not.toContain("diff_versions");
    });
  });

  describe("FEATURE_VERSION_DIFF_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_VERSION_DIFF_ENABLED = "true";
    });

    it("computes owner REST diff against draft after edits", async () => {
      const user = await createTestUser();
      const portfolio = await createPortfolio(user._id, { title: "Published Title" });
      await portfolioDraftService.ensureDraft(portfolio._id);
      await portfolioDraftService.updateDraftPortfolio(portfolio._id, { title: "Draft Title" });
      await seedVersionSnapshot(portfolio, { title: "Published Title" });

      const res = await request(ownerApp)
        .get(`/api/portfolios/${portfolio._id}/versions/1/diff?against=draft`)
        .set("x-test-user-id", String(user._id));
      expect(res.status).toBe(200);
      expect(res.body.diff.summary.changed).toBeGreaterThanOrEqual(1);
      expect(res.body.diff.changes.some((c) => c.path === "settings.title")).toBe(true);
    });

    it("returns 404 for non-owner on owner diff", async () => {
      const user = await createTestUser();
      const stranger = await createTestUser();
      const portfolio = await createPortfolio(user._id);
      await seedVersionSnapshot(portfolio);
      const res = await request(ownerApp)
        .get(`/api/portfolios/${portfolio._id}/versions/1/diff`)
        .set("x-test-user-id", String(stranger._id));
      expect(res.status).toBe(404);
    });

    it("exposes public API version list, detail, and diff", async () => {
      const user = await createTestUser();
      const portfolio = await createPortfolio(user._id, { title: "Pub Live" });
      await portfolioDraftService.ensureDraft(portfolio._id);
      await portfolioDraftService.updateDraftPortfolio(portfolio._id, { title: "Pub Draft" });
      await seedVersionSnapshot(portfolio, { title: "Pub Live" });

      const key = await createKey({
        userId: user._id,
        scopes: ["sites:read"],
        name: "PubVD",
      });
      const auth = { Authorization: `Bearer ${key.secret}` };

      const list = await request(publicApp).get(`/api/public/v1/sites/${portfolio._id}/versions`).set(auth);
      expect(list.status).toBe(200);
      expect(list.body.data.versions[0].versionNumber).toBe(1);

      const detail = await request(publicApp)
        .get(`/api/public/v1/sites/${portfolio._id}/versions/1`)
        .set(auth);
      expect(detail.status).toBe(200);
      expect(detail.body.data.snapshot.title).toBe("Pub Live");

      const diff = await request(publicApp)
        .get(`/api/public/v1/sites/${portfolio._id}/versions/1/diff?against=draft`)
        .set(auth);
      expect(diff.status).toBe(200);
      expect(diff.body.data.changes.some((c) => c.path === "settings.title")).toBe(true);
    });

    it("returns 404 for another user's site on public API", async () => {
      const owner = await createTestUser();
      const stranger = await createTestUser();
      const portfolio = await createPortfolio(owner._id);
      await seedVersionSnapshot(portfolio);
      const key = await createKey({
        userId: stranger._id,
        scopes: ["sites:read"],
        name: "Other",
      });
      const res = await request(publicApp)
        .get(`/api/public/v1/sites/${portfolio._id}/versions`)
        .set("Authorization", `Bearer ${key.secret}`);
      expect(res.status).toBe(404);
    });

    it("supports MCP get_version and diff_versions", async () => {
      const user = await createTestUser();
      const portfolio = await createPortfolio(user._id, { title: "MCP Live" });
      await portfolioDraftService.ensureDraft(portfolio._id);
      await portfolioDraftService.updateDraftPortfolio(portfolio._id, { title: "MCP Draft" });
      await seedVersionSnapshot(portfolio, { title: "MCP Live" });

      const key = await createKey({
        userId: user._id,
        scopes: ["sites:read", "sites:write"],
        name: "McpVD",
      });
      const headers = {
        Authorization: `Bearer ${key.secret}`,
        Accept: "application/json, text/event-stream",
      };

      const listed = await request(mcpApp)
        .post("/api/mcp")
        .set(headers)
        .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      const listText = JSON.stringify(listed.body);
      expect(listText).toContain("get_version");
      expect(listText).toContain("diff_versions");

      const got = await request(mcpApp)
        .post("/api/mcp")
        .set(headers)
        .send({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "get_version",
            arguments: { siteId: String(portfolio._id), versionNumber: 1 },
          },
        });
      expect(got.status).toBe(200);
      expect(JSON.stringify(got.body)).toContain("MCP Live");

      const diffed = await request(mcpApp)
        .post("/api/mcp")
        .set(headers)
        .send({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "diff_versions",
            arguments: { siteId: String(portfolio._id), versionNumber: 1, against: "draft" },
          },
        });
      expect(diffed.status).toBe(200);
      expect(JSON.stringify(diffed.body)).toContain("settings.title");
    });

    describe("end-to-end diff routes", () => {
      async function publishPortfolio(user, portfolio) {
        await portfolioDraftService.ensureDraft(portfolio._id);
        const res = await request(ownerApp)
          .post(`/api/portfolios/${portfolio._id}/publish`)
          .set("x-test-user-id", String(user._id));
        expect(res.status).toBe(200);
        return res.body.versionNumber;
      }

      it("returns zero diff for unchanged site against draft and published", async () => {
        const user = await createTestUser();
        const portfolio = await createPortfolio(user._id, {
          title: "Stable Site",
          sections: [
            { type: "summary", order: 0, data: { name: "Pat" } },
            { type: "about", order: 1, data: { body: "Hello" } },
          ],
        });
        const versionNumber = await publishPortfolio(user, portfolio);

        for (const against of ["draft", "published"]) {
          const res = await request(ownerApp)
            .get(`/api/portfolios/${portfolio._id}/versions/${versionNumber}/diff?against=${against}`)
            .set("x-test-user-id", String(user._id));
          expect(res.status).toBe(200);
          expect(res.body.diff.summary).toEqual({ added: 0, removed: 0, moved: 0, changed: 0 });
        }
      });

      it("reports one section data change after a real section edit", async () => {
        const user = await createTestUser();
        const portfolio = await createPortfolio(user._id, {
          title: "Edit Site",
          sections: [
            { type: "summary", order: 0, data: { name: "Before" } },
            { type: "about", order: 1, data: { body: "Static" } },
          ],
        });
        const versionNumber = await publishPortfolio(user, portfolio);
        const live = await Portfolio.findById(portfolio._id).lean();
        const summaryId = live.sections.find((s) => s.type === "summary")._id.toString();

        const patched = await request(ownerApp)
          .patch(`/api/portfolios/${portfolio._id}/sections/${summaryId}`)
          .set("x-test-user-id", String(user._id))
          .send({ data: { name: "After edit" } });
        expect(patched.status).toBe(200);

        const res = await request(ownerApp)
          .get(`/api/portfolios/${portfolio._id}/versions/${versionNumber}/diff?against=draft`)
          .set("x-test-user-id", String(user._id));
        expect(res.status).toBe(200);
        expect(res.body.diff.summary).toMatchObject({ added: 0, removed: 0, changed: 1 });
        expect(res.body.diff.changes.some((c) => c.sectionType === "summary" && c.kind === "changed")).toBe(
          true
        );
      });

      it("reports reorder without spurious add/remove", async () => {
        const user = await createTestUser();
        const portfolio = await createPortfolio(user._id, {
          title: "Reorder Site",
          sections: [
            { type: "summary", order: 0, data: { name: "One" } },
            { type: "about", order: 1, data: { body: "Two" } },
          ],
        });
        const versionNumber = await publishPortfolio(user, portfolio);
        const live = await Portfolio.findById(portfolio._id).lean();
        const ordered = [...live.sections].sort((a, b) => a.order - b.order);
        const reorderedIds = [ordered[1]._id.toString(), ordered[0]._id.toString()];

        const reorder = await request(ownerApp)
          .patch(`/api/portfolios/${portfolio._id}/reorder`)
          .set("x-test-user-id", String(user._id))
          .send({ orderedIds: reorderedIds });
        expect(reorder.status).toBe(200);

        const res = await request(ownerApp)
          .get(`/api/portfolios/${portfolio._id}/versions/${versionNumber}/diff?against=draft`)
          .set("x-test-user-id", String(user._id));
        expect(res.status).toBe(200);
        expect(res.body.diff.summary.added).toBe(0);
        expect(res.body.diff.summary.removed).toBe(0);
        expect(res.body.diff.summary.moved).toBeGreaterThanOrEqual(1);
        expect(res.body.diff.summary.changed).toBe(0);
      });
    });

    it("records a version when MCP add_component mutates the draft", async () => {
      process.env.FEATURE_COMPONENTS_ENABLED = "true";
      const user = await createTestUser();
      const portfolio = await createPortfolio(user._id);
      await portfolioDraftService.ensureDraft(portfolio._id);
      const before = await PortfolioVersion.countDocuments({ portfolioId: portfolio._id });

      const key = await createKey({
        userId: user._id,
        scopes: ["sites:read", "sites:write"],
        name: "CompVer",
      });

      const added = await request(mcpApp)
        .post("/api/mcp")
        .set({
          Authorization: `Bearer ${key.secret}`,
          Accept: "application/json, text/event-stream",
        })
        .send({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "add_component",
            arguments: {
              siteId: String(portfolio._id),
              type: "SocialLinks",
              props: {
                title: "Follow",
                platforms: {
                  github: true,
                  twitter: false,
                  linkedin: false,
                  instagram: false,
                  website: false,
                },
              },
            },
          },
        });
      expect(added.status).toBe(200);
      expect(JSON.stringify(added.body)).toContain("versionNumber");

      const after = await PortfolioVersion.countDocuments({ portfolioId: portfolio._id });
      expect(after).toBeGreaterThan(before);
    });
  });
});