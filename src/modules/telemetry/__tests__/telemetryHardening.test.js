const express = require("express");
const request = require("supertest");
const LocationPing = require("../../../shared/models/LocationPing");
const telemetryRoutes = require("../telemetry.routes");
const { telemetryVisitIpLimit } = require("../telemetry.routes");

jest.mock("geoip-lite", () => ({
  lookup: jest.fn(() => ({ city: "Test", region: "TR", country: "US" })),
}));

const app = express();
app.use(express.json());
app.use("/api/telemetry", telemetryRoutes);

const PII_PAGE = "/secret/path?token=leak-value#frag";
const envSnapshot = process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED;

describe("telemetry visit hardening", () => {
  beforeEach(async () => {
    await LocationPing.deleteMany({});
    if (telemetryVisitIpLimit?.reset) {
      await telemetryVisitIpLimit.reset();
    }
  });

  afterEach(async () => {
    if (envSnapshot === undefined) {
      delete process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED;
    } else {
      process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED = envSnapshot;
    }
    if (telemetryVisitIpLimit?.reset) {
      await telemetryVisitIpLimit.reset();
    }
  });

  describe("FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED;
    });

    it("accepts non-path page values like main", async () => {
      const res = await request(app).post("/api/telemetry/visit").send({ page: "not-a-path" });
      expect(res.status).toBe(201);
      const stored = await LocationPing.findOne().lean();
      expect(stored.page).toBe("not-a-path");
    });
  });

  describe("FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED = "true";
    });

    it("stores normalized pathname for valid telemetry", async () => {
      const res = await request(app)
        .post("/api/telemetry/visit")
        .send({ page: PII_PAGE });
      expect(res.status).toBe(201);
      expect(res.body.page).toBe("/secret/path");
      const stored = await LocationPing.findOne().lean();
      expect(stored.page).toBe("/secret/path");
      expect(JSON.stringify(res.body)).not.toContain("leak-value");
    });

    it("rejects pages that do not start with slash without echoing input", async () => {
      const res = await request(app)
        .post("/api/telemetry/visit")
        .send({ page: "https://evil.example.test/x" });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Invalid page");
      expect(JSON.stringify(res.body)).not.toContain("evil");
      expect(await LocationPing.countDocuments()).toBe(0);
    });

    it("returns 429 when per-IP limit is exceeded", async () => {
      const ip = "203.0.113.77";
      for (let i = 0; i < 120; i += 1) {
        const res = await request(app)
          .post("/api/telemetry/visit")
          .set("X-Forwarded-For", ip)
          .send({ page: `/p-${i}` });
        expect(res.status).toBe(201);
      }
      const blocked = await request(app)
        .post("/api/telemetry/visit")
        .set("X-Forwarded-For", ip)
        .send({ page: "/blocked" });
      expect(blocked.status).toBe(429);
      expect(blocked.body).toEqual({ error: "Too many requests" });
    });
  });
});