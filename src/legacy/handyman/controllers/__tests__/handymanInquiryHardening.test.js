const express = require("express");
const request = require("supertest");

jest.mock("nodemailer", () => {
  const sendMail = jest.fn().mockResolvedValue({ ok: true });
  return { createTransport: jest.fn(() => ({ sendMail })) };
});

jest.mock("../../models/HandymanTemplate", () => ({
  findById: jest.fn(),
}));

jest.mock("../../models/handymanInquiryModel", () => ({
  create: jest.fn(),
}));

jest.mock("../../../../modules/portfolios/models/Portfolio", () => ({
  findById: jest.fn(),
}));

jest.mock("../../../../shared/models/User", () => ({
  findById: jest.fn(),
}));

jest.mock("../../../../modules/public-api/lifecycleEvents", () => ({
  notifyLeadCaptured: jest.fn(),
  notifyFormSubmitted: jest.fn(),
}));

const HandymanTemplate = require("../../models/HandymanTemplate");
const HandymanInquiry = require("../../models/handymanInquiryModel");
const handymanInquiryRoutes = require("../../routes/handymanInquiryRoutes");
const { handymanInquiryIpLimit } = require("../../routes/handymanInquiryRoutes");

const app = express();
app.use(express.json());
app.use("/api/handyman/inquiries", handymanInquiryRoutes);

const TEMPLATE_ID = "507f1f77bcf86cd799439011";
const PII_EMAIL = "secret.inquiry@leak.example";
const PII_NAME = "Secret Visitor Name";

const envSnapshot = process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED;

function validBody(overrides = {}) {
  return {
    templateId: TEMPLATE_ID,
    name: "Pat Example",
    email: "pat@example.test",
    phone: "+15551234567",
    message: "Synthetic message for testing.",
    selectedServiceTitles: ["Fix Door"],
    ...overrides,
  };
}

describe("handyman inquiry hardening", () => {
  beforeEach(() => {
    HandymanTemplate.findById.mockImplementation(() => ({
      lean: async () => ({
        _id: TEMPLATE_ID,
        userId: "507f1f77bcf86cd799439099",
        contact: { email: "owner@example.test" },
        services: [{ title: "Fix Door", price: 50 }],
      }),
    }));
    HandymanInquiry.create.mockResolvedValue({
      _id: "507f1f77bcf86cd799439088",
      createdAt: new Date(),
    });
    if (handymanInquiryIpLimit?.reset) {
      return handymanInquiryIpLimit.reset();
    }
    return undefined;
  });

  afterEach(async () => {
    if (envSnapshot === undefined) {
      delete process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED;
    } else {
      process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED = envSnapshot;
    }
    if (handymanInquiryIpLimit?.reset) {
      await handymanInquiryIpLimit.reset();
    }
  });

  describe("FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED;
    });

    it("accepts non-string fields like main without strict validation", async () => {
      const res = await request(app).post("/api/handyman/inquiries").send({
        templateId: TEMPLATE_ID,
        name: 42,
        email: "pat@example.test",
        message: "hello",
      });
      expect(res.status).toBe(201);
      expect(HandymanInquiry.create).toHaveBeenCalled();
    });
  });

  describe("FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_PUBLIC_INTAKE_HARDENING_ENABLED = "true";
    });

    it("accepts valid inquiries", async () => {
      const res = await request(app).post("/api/handyman/inquiries").send(validBody());
      expect(res.status).toBe(201);
      expect(HandymanInquiry.create).toHaveBeenCalled();
    });

    it("rejects invalid email without echoing submitted values", async () => {
      const res = await request(app)
        .post("/api/handyman/inquiries")
        .send(validBody({ email: "not-an-email", name: PII_NAME }));
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid email");
      expect(JSON.stringify(res.body)).not.toContain(PII_NAME);
      expect(JSON.stringify(res.body)).not.toContain("not-an-email");
      expect(HandymanInquiry.create).not.toHaveBeenCalled();
    });

    it("rejects object fields without storing or emailing", async () => {
      const res = await request(app)
        .post("/api/handyman/inquiries")
        .send(
          validBody({
            email: PII_EMAIL,
            name: { secret: "pii-object-VALUE" },
          })
        );
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid name");
      expect(JSON.stringify(res.body)).not.toContain(PII_EMAIL);
      expect(JSON.stringify(res.body)).not.toContain("pii-object");
      expect(HandymanInquiry.create).not.toHaveBeenCalled();
    });

    it("returns 429 when per-IP limit is exceeded", async () => {
      const ip = "203.0.113.88";
      for (let i = 0; i < 20; i += 1) {
        const res = await request(app)
          .post("/api/handyman/inquiries")
          .set("X-Forwarded-For", ip)
          .send(validBody({ email: `user${i}@example.test` }));
        expect(res.status).toBe(201);
      }
      const blocked = await request(app)
        .post("/api/handyman/inquiries")
        .set("X-Forwarded-For", ip)
        .send(validBody({ email: "blocked@example.test" }));
      expect(blocked.status).toBe(429);
      expect(blocked.body).toEqual({ error: "Too many requests" });
    });
  });
});