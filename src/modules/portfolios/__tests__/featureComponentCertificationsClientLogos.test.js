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
  buildPuckConfig,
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
    template: "agent",
    title: "Certs Logos Demo",
    visibility: "public",
    slug: `certs-${nonce()}`,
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

function sampleCertificationsProps(overrides = {}) {
  return {
    sectionTitle: "Credentials @example.test",
    items: [
      {
        name: "Synthetic cloud cert",
        issuer: "Example Test Authority",
        credentialId: "CERT-001",
        earnedDate: "2024-01",
        expiresDate: "2026-01",
        url: "https://example.test/credentials/cert-001",
      },
    ],
    ...overrides,
  };
}

function sampleClientLogosProps(overrides = {}) {
  return {
    sectionTitle: "Trusted by",
    sectionIntro: "Partners from https://example.test only.",
    items: [
      {
        name: "Example Test Co",
        logoUrl: "https://cdn.example.test/logos/partner.png",
        url: "https://example.test/partners/example-test",
      },
    ],
    ...overrides,
  };
}

function seedLegacySections() {
  return [
    { type: "hero", order: 0, data: { headline: "Welcome" } },
    {
      type: "certifications",
      order: 1,
      data: {
        sectionTitle: "Legacy certs",
        items: [{ name: "Legacy", url: "javascript:legacy-cert" }],
        editorNote: "preserve-cert-meta",
      },
    },
    {
      type: "clientLogos",
      order: 2,
      data: {
        sectionTitle: "Legacy logos",
        items: [{ name: "Legacy", logoUrl: "//evil.example.test/logo.png", url: "vbscript:legacy" }],
        editorNote: "preserve-logo-meta",
      },
    },
    {
      type: "services",
      order: 3,
      data: {
        title: "Offerings",
        items: [{ title: "Synthetic service", description: "For @example.test only." }],
      },
    },
  ];
}

function setFlags({ certifications, clientLogos }) {
  if (certifications) process.env.FEATURE_COMPONENT_CERTIFICATIONS_ENABLED = "true";
  else delete process.env.FEATURE_COMPONENT_CERTIFICATIONS_ENABLED;
  if (clientLogos) process.env.FEATURE_COMPONENT_CLIENT_LOGOS_ENABLED = "true";
  else delete process.env.FEATURE_COMPONENT_CLIENT_LOGOS_ENABLED;
}

describe("Certifications and ClientLogos feature components", () => {
  const envSnapshot = {};

  beforeAll(() => {
    envSnapshot.components = process.env.FEATURE_COMPONENTS_ENABLED;
    envSnapshot.drafts = process.env.SITE_DRAFTS_ENABLED;
    envSnapshot.certifications = process.env.FEATURE_COMPONENT_CERTIFICATIONS_ENABLED;
    envSnapshot.clientLogos = process.env.FEATURE_COMPONENT_CLIENT_LOGOS_ENABLED;
  });

  afterAll(() => {
    Object.entries({
      FEATURE_COMPONENTS_ENABLED: envSnapshot.components,
      SITE_DRAFTS_ENABLED: envSnapshot.drafts,
      FEATURE_COMPONENT_CERTIFICATIONS_ENABLED: envSnapshot.certifications,
      FEATURE_COMPONENT_CLIENT_LOGOS_ENABLED: envSnapshot.clientLogos,
    }).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });

  beforeEach(async () => {
    process.env.FEATURE_COMPONENTS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    setFlags({ certifications: false, clientLogos: false });
    await User.findOneAndUpdate(
      { _id: TEST_USER_ID },
      {
        username: `certs_owner_${nonce()}`,
        email: `certs.owner.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
      },
      { upsert: true, new: true }
    );
  });

  describe("independent feature flags", () => {
    it("lists only Certifications when that flag is on", async () => {
      setFlags({ certifications: true, clientLogos: false });
      const config = buildPuckConfig();
      expect(config.components.Certifications).toBeDefined();
      expect(config.components.ClientLogos).toBeUndefined();
    });

    it("lists only ClientLogos when that flag is on", async () => {
      setFlags({ certifications: false, clientLogos: true });
      const config = buildPuckConfig();
      expect(config.components.ClientLogos).toBeDefined();
      expect(config.components.Certifications).toBeUndefined();
    });
  });

  describe("both flags OFF", () => {
    it("omits both from catalogs and keeps stored sections non-component", async () => {
      const site = await createOwnerPortfolio({ sections: seedLegacySections() });
      const writeKey = await issueWriteKey();

      const ownerListed = await request(ownerApp).get(`/api/portfolios/components?siteId=${site._id}`);
      expect(ownerListed.body.config.components.Certifications).toBeUndefined();
      expect(ownerListed.body.config.components.ClientLogos).toBeUndefined();

      expect(componentIdForBlockType("certifications")).toBeNull();
      expect(componentIdForBlockType("clientLogos")).toBeNull();

      const certSectionId = site.sections.find((s) => s.type === "certifications")._id.toString();
      const logoSectionId = site.sections.find((s) => s.type === "clientLogos")._id.toString();

      const addCert = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Certifications", props: sampleCertificationsProps() });
      expect(addCert.status).toBe(404);
      expect(addCert.body.error.code).toBe("FEATURE_COMPONENT_CERTIFICATIONS_DISABLED");

      const addLogo = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "ClientLogos", props: sampleClientLogosProps() });
      expect(addLogo.status).toBe(404);
      expect(addLogo.body.error.code).toBe("FEATURE_COMPONENT_CLIENT_LOGOS_DISABLED");

      const patched = await request(publicApp)
        .patch(`/api/public/v1/sites/${site._id}/components/${certSectionId}`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ props: sampleCertificationsProps() });
      expect(patched.status).toBe(400);
      expect(patched.body.error.code).toBe("not_a_component");

      const after = await Portfolio.findById(site._id).lean();
      const certStored = after.sections.find((s) => s._id.toString() === certSectionId);
      const logoStored = after.sections.find((s) => s._id.toString() === logoSectionId);
      expect(certStored.data.items[0].url).toBe("javascript:legacy-cert");
      expect(certStored.data.editorNote).toBe("preserve-cert-meta");
      expect(logoStored.data.items[0].url).toBe("vbscript:legacy");
      expect(logoStored.data.editorNote).toBe("preserve-logo-meta");
    });
  });

  describe("FEATURE_COMPONENT_CERTIFICATIONS_ENABLED=true", () => {
    beforeEach(() => {
      setFlags({ certifications: true, clientLogos: false });
    });

    it("rejects unsafe credential URLs", () => {
      for (const bad of ["javascript:alert(1)", "data:text/html,evil", "vbscript:msgbox(1)", "//evil.example.test"]) {
        expect(() =>
          validateComponentProps("Certifications", {
            items: [{ name: "x", url: bad }],
          })
        ).toThrow(/http\(s\)|same-site path|must use http or https/i);
      }
    });

    it("accepts https and same-site paths with adapter round-trip", () => {
      const validated = validateComponentProps("Certifications", {
        items: [{ name: "A", url: "https://example.test/cred", earnedDate: "2024" }],
      });
      expect(validated.items[0].url).toBe("https://example.test/cred");

      const validatedPath = validateComponentProps("Certifications", {
        items: [{ name: "B", url: "/credentials/b" }],
      });
      expect(validatedPath.items[0].url).toBe("/credentials/b");

      const existing = { editorNote: "keep", sectionTitle: "Old", items: [] };
      const puck = sectionDataToPuckProps("Certifications", existing);
      const roundTrip = puckPropsToSectionData(
        "Certifications",
        { ...puck, ...sampleCertificationsProps() },
        "agent",
        existing
      );
      expect(roundTrip.editorNote).toBe("keep");
      expect(roundTrip.items[0].url).toBe("https://example.test/credentials/cert-001");
    });

    it("adds certifications via public API", async () => {
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
      const added = await request(publicApp)
        .post(`/api/public/v1/sites/${site._id}/components`)
        .set("Authorization", `Bearer ${writeKey.secret}`)
        .send({ type: "Certifications", props: sampleCertificationsProps() });
      expect(added.status).toBe(201);
      expect(added.body.data.section.blockType).toBe("certifications");
      expect(FEATURE_GATED_COMPONENTS.Certifications.disabledCode).toBe(
        "FEATURE_COMPONENT_CERTIFICATIONS_DISABLED"
      );
    });
  });

  describe("FEATURE_COMPONENT_CLIENT_LOGOS_ENABLED=true", () => {
    beforeEach(() => {
      setFlags({ certifications: false, clientLogos: true });
    });

    it("rejects unsafe logo and link URLs", () => {
      for (const bad of ["javascript:alert(1)", "data:image/png,x", "vbscript:x", "//cdn.evil.test"]) {
        expect(() =>
          validateComponentProps("ClientLogos", {
            items: [{ name: "x", logoUrl: bad }],
          })
        ).toThrow(/http\(s\)|same-site path|must use http or https/i);

        expect(() =>
          validateComponentProps("ClientLogos", {
            items: [{ name: "x", url: bad }],
          })
        ).toThrow(/http\(s\)|same-site path|must use http or https/i);
      }
    });

    it("accepts https logo/link and round-trips adapters", () => {
      const validated = validateComponentProps("ClientLogos", sampleClientLogosProps());
      expect(validated.items[0].logoUrl).toBe("https://cdn.example.test/logos/partner.png");
      expect(validated.items[0].url).toBe("https://example.test/partners/example-test");

      const existing = { editorNote: "logo-meta", sectionTitle: "Old", items: [] };
      const puck = sectionDataToPuckProps("ClientLogos", existing);
      const roundTrip = puckPropsToSectionData(
        "ClientLogos",
        { ...puck, ...sampleClientLogosProps() },
        "agent",
        existing
      );
      expect(roundTrip.editorNote).toBe("logo-meta");
      expect(roundTrip.items[0].logoUrl).toBe("https://cdn.example.test/logos/partner.png");
    });

    it("adds client logos via MCP", async () => {
      process.env.MCP_SITE_TOOLS_ENABLED = "true";
      const site = await createOwnerPortfolio();
      const writeKey = await issueWriteKey();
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
            arguments: {
              siteId: String(site._id),
              type: "ClientLogos",
              props: sampleClientLogosProps(),
            },
          },
        });
      expect(JSON.stringify(parseMcpBody(mcp.body))).toContain("clientLogos");
      delete process.env.MCP_SITE_TOOLS_ENABLED;
    });
  });
});