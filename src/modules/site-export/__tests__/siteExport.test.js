const express = require("express");
const request = require("supertest");
const Portfolio = require("../../portfolios/models/Portfolio");
const User = require("../../../shared/models/User");
const { isCodeExportEnabled } = require("../../../shared/config/featureCodeExport");

const OWNER_ID = "507f1f77bcf86cd799439011";
const OTHER_ID = "507f1f77bcf86cd799439022";

jest.mock("../../../shared/middleware/auth", () => (req, _res, next) => {
  const id = req.headers["x-test-user-id"] || OWNER_ID;
  req.user = { _id: id, id, email: "owner@example.test" };
  next();
});

jest.mock("../../../shared/services/s3Service", () => ({
  deleteManyByPrefix: jest.fn().mockResolvedValue(undefined),
}));

function listZipEntryNames(buffer) {
  const names = [];
  let i = 0;
  while (i < buffer.length - 30) {
    if (buffer.readUInt32LE(i) === 0x04034b50) {
      const nameLen = buffer.readUInt16LE(i + 26);
      const compSize = buffer.readUInt32LE(i + 18);
      names.push(buffer.toString("utf8", i + 30, i + 30 + nameLen));
      i += 30 + nameLen + compSize;
      continue;
    }
    i += 1;
  }
  return names;
}

function readZipFile(buffer, filename) {
  let i = 0;
  while (i < buffer.length - 30) {
    if (buffer.readUInt32LE(i) === 0x04034b50) {
      const nameLen = buffer.readUInt16LE(i + 26);
      const compSize = buffer.readUInt32LE(i + 18);
      const name = buffer.toString("utf8", i + 30, i + 30 + nameLen);
      const dataStart = i + 30 + nameLen;
      if (name === filename) {
        return buffer.toString("utf8", dataStart, dataStart + compSize);
      }
      i = dataStart + compSize;
      continue;
    }
    i += 1;
  }
  return null;
}

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function sampleSections() {
  return [
    {
      type: "hero",
      order: 0,
      visible: true,
      data: { practiceName: "Demo @example.test", tagline: "Synthetic portfolio" },
    },
    {
      type: "services",
      order: 1,
      visible: true,
      data: {
        title: "Offerings",
        items: [{ title: "Consult", description: "For @example.test" }],
      },
    },
  ];
}

describe("site-export", () => {
  const envSnapshot = process.env.FEATURE_CODE_EXPORT_ENABLED;

  beforeAll(() => {
    process.env.FEATURE_CODE_EXPORT_ENABLED = "true";
  });

  afterAll(() => {
    if (envSnapshot === undefined) delete process.env.FEATURE_CODE_EXPORT_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ENABLED = envSnapshot;
  });

  describe("GET /api/portfolios/:id/export", () => {
    let app;

    beforeEach(async () => {
      process.env.FEATURE_CODE_EXPORT_ENABLED = "true";
      await User.findOneAndUpdate(
        { _id: OWNER_ID },
        {
          username: `exp_${nonce()}`,
          email: `export.owner.${nonce()}@example.test`,
          password: "synthetic-password",
          userKey: `uk_${nonce()}`,
          practiceId: `pid_${nonce()}`,
          role: "customer",
          name: "Export Owner",
        },
        { upsert: true }
      );
      await User.findOneAndUpdate(
        { _id: OTHER_ID },
        {
          username: `exp_o_${nonce()}`,
          email: `export.other.${nonce()}@example.test`,
          password: "synthetic-password",
          userKey: `uk_${nonce()}`,
          practiceId: `pid_${nonce()}`,
          role: "customer",
          name: "Other User",
        },
        { upsert: true }
      );
    });

    beforeAll(async () => {
      const mongoose = require("mongoose");
      if (mongoose.connection.readyState !== 1) {
        await mongoose.connection.asPromise();
      }
      app = express();
      app.use(express.json());
      const { mountSiteExport } = require("../mountSiteExport");
      mountSiteExport(app);
    });

    it("returns 404 FEATURE_CODE_EXPORT_DISABLED when flag is off", async () => {
      process.env.FEATURE_CODE_EXPORT_ENABLED = "";
      const site = await Portfolio.create({
        owner: OWNER_ID,
        template: "healthcare",
        title: "Disabled Export",
        slug: `off-${nonce()}`,
        sections: sampleSections(),
      });

      const res = await request(app).get(`/api/portfolios/${site._id}/export`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("FEATURE_CODE_EXPORT_DISABLED");
      expect(isCodeExportEnabled()).toBe(false);
      process.env.FEATURE_CODE_EXPORT_ENABLED = "true";
    });

    it("returns 400 for invalid portfolio id", async () => {
      const res = await request(app).get("/api/portfolios/not-an-object-id/export");
      expect(res.status).toBe(400);
    });

    it("returns 400 for invalid query params", async () => {
      const site = await Portfolio.create({
        owner: OWNER_ID,
        template: "agent",
        title: "Query",
        slug: `q-${nonce()}`,
        sections: sampleSections(),
      });

      const badSource = await request(app)
        .get(`/api/portfolios/${site._id}/export`)
        .query({ source: "live" });
      expect(badSource.status).toBe(400);

      const badFormat = await request(app)
        .get(`/api/portfolios/${site._id}/export`)
        .query({ format: "tar" });
      expect(badFormat.status).toBe(400);
    });

    it("returns 404 for missing portfolio and non-owner", async () => {
      const site = await Portfolio.create({
        owner: OWNER_ID,
        template: "agent",
        title: "Private",
        slug: `p-${nonce()}`,
        sections: sampleSections(),
      });

      const missing = await request(app).get(
        `/api/portfolios/507f1f77bcf86cd799439099/export`
      );
      expect(missing.status).toBe(404);

      const forbidden = await request(app)
        .get(`/api/portfolios/${site._id}/export`)
        .set("x-test-user-id", OTHER_ID);
      expect(forbidden.status).toBe(404);
    });

    it("returns application/zip with required files when enabled", async () => {
      const site = await Portfolio.create({
        owner: OWNER_ID,
        template: "healthcare",
        title: "Export Me",
        slug: `ok-${nonce()}`,
        sections: sampleSections(),
      });

      const res = await request(app)
        .get(`/api/portfolios/${site._id}/export`)
        .query({ source: "published", format: "zip" })
        .buffer(true)
        .parse((response, done) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () => done(null, Buffer.concat(chunks)));
        });

      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/application\/zip/);
      expect(res.headers["content-disposition"]).toMatch(/attachment; filename="ok-.*-site\.zip"/);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(Buffer.isBuffer(res.body)).toBe(true);

      const names = listZipEntryNames(res.body);
      expect(names.sort()).toEqual(["README.txt", "index.html", "styles.css"]);

      const html = readZipFile(res.body, "index.html");
      expect(html).toContain("Demo @example.test");
      expect(html).not.toContain(OWNER_ID);
    });
  });
});