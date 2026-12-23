const express = require("express");
const request = require("supertest");
const ContactMeForm = require("../contactMeForm.model");
const contactRoutes = require("../contactMeForm.routes");
const { contactFormIpLimit } = require("../contactMeForm.routes");
const { PLATFORM_CONTACT_SITE_ID } = require("../contactOwnerResolution");

const mockSendGenericContactEmails = jest.fn().mockResolvedValue(undefined);
jest.mock("../../../shared/services/emailService", () => ({
  sendGenericContactEmails: (...args) => mockSendGenericContactEmails(...args),
}));

const app = express();
app.use(express.json());
app.use("/api/contact", contactRoutes);

const PII_NAME = "Secret Visitor Name";
const PII_EMAIL = "secret.visitor@leak.example";
const PII_MESSAGE = "Do not echo this message body in errors";

const envSnapshot = {
  hardening: process.env.FEATURE_CONTACT_FORM_HARDENING_ENABLED,
  adminEmail: process.env.ADMIN_EMAIL,
};

function validBody(overrides = {}) {
  return {
    name: PII_NAME,
    email: PII_EMAIL,
    message: PII_MESSAGE,
    ...overrides,
  };
}

describe("contact form hardening", () => {
  beforeEach(async () => {
    mockSendGenericContactEmails.mockClear();
    process.env.ADMIN_EMAIL = "admin.contact@example.test";
    await ContactMeForm.deleteMany({ portfolioId: PLATFORM_CONTACT_SITE_ID });
    if (contactFormIpLimit?.reset) {
      await contactFormIpLimit.reset();
    }
  });

  afterEach(async () => {
    if (envSnapshot.hardening === undefined) {
      delete process.env.FEATURE_CONTACT_FORM_HARDENING_ENABLED;
    } else {
      process.env.FEATURE_CONTACT_FORM_HARDENING_ENABLED = envSnapshot.hardening;
    }
    if (envSnapshot.adminEmail === undefined) delete process.env.ADMIN_EMAIL;
    else process.env.ADMIN_EMAIL = envSnapshot.adminEmail;
    if (contactFormIpLimit?.reset) {
      await contactFormIpLimit.reset();
    }
  });

  describe("FEATURE_CONTACT_FORM_HARDENING_ENABLED=false", () => {
    beforeEach(() => {
      delete process.env.FEATURE_CONTACT_FORM_HARDENING_ENABLED;
    });

    it("keeps legacy required-field validation for missing values", async () => {
      const res = await request(app).post("/api/contact").send({
        name: "",
        email: PII_EMAIL,
        message: PII_MESSAGE,
      });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        success: false,
        message: "Name, email, and message are required",
      });
    });

    it("accepts truthy non-string fields like main (no strict type check)", async () => {
      const res = await request(app).post("/api/contact").send({
        name: 42,
        email: PII_EMAIL,
        message: PII_MESSAGE,
      });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe("Contact message sent successfully");
      const stored = await ContactMeForm.findOne({ email: PII_EMAIL }).lean();
      expect(stored).toBeTruthy();
      expect(String(stored.name)).toBe("42");
    });

    it("does not intercept honeypot submissions", async () => {
      const res = await request(app).post("/api/contact").send({
        ...validBody({ email: `hp.off.${Date.now()}@example.test` }),
        _hp: "bot",
      });
      expect(res.status).toBe(201);
      expect(res.body.message).toBe("Contact message sent successfully");
      expect(await ContactMeForm.countDocuments({ portfolioId: PLATFORM_CONTACT_SITE_ID })).toBe(1);
    });

    it("does not apply per-IP rate limiting", async () => {
      const ip = "203.0.113.44";
      for (let i = 0; i < 22; i += 1) {
        const res = await request(app)
          .post("/api/contact")
          .set("X-Forwarded-For", ip)
          .send(validBody({ email: `bulk.${i}@example.test` }));
        expect(res.status).toBe(201);
      }
    });
  });

  describe("FEATURE_CONTACT_FORM_HARDENING_ENABLED=true", () => {
    beforeEach(() => {
      process.env.FEATURE_CONTACT_FORM_HARDENING_ENABLED = "true";
    });

    it("rejects non-string name, email, or message with 400", async () => {
      for (const [field, value] of [
        ["name", 99],
        ["email", { bad: true }],
        ["message", ["array"]],
      ]) {
        const body = validBody({ [field]: value });
        const res = await request(app).post("/api/contact").send(body);
        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        expect(JSON.stringify(res.body)).not.toContain(PII_EMAIL);
        expect(JSON.stringify(res.body)).not.toContain(PII_MESSAGE);
      }
    });

    it("rejects empty trimmed fields and oversize values", async () => {
      const whitespace = await request(app)
        .post("/api/contact")
        .send(validBody({ name: "   " }));
      expect(whitespace.status).toBe(400);

      const longName = await request(app)
        .post("/api/contact")
        .send(validBody({ name: "a".repeat(121) }));
      expect(longName.status).toBe(400);
      expect(longName.body.message).toMatch(/maximum length/i);
      expect(JSON.stringify(longName.body)).not.toContain("a".repeat(121));

      const longMessage = await request(app)
        .post("/api/contact")
        .send(validBody({ message: "m".repeat(2001) }));
      expect(longMessage.status).toBe(400);
    });

    it("rejects invalid email format without echoing the address", async () => {
      const bad = await request(app)
        .post("/api/contact")
        .send(validBody({ email: "not-an-email" }));
      expect(bad.status).toBe(400);
      expect(bad.body.message).toMatch(/valid address/i);
      expect(JSON.stringify(bad.body)).not.toContain("not-an-email");
    });

    it("accepts valid submissions and trims fields", async () => {
      const email = `trim.${Date.now()}@example.test`;
      const res = await request(app).post("/api/contact").send({
        name: "  Trim Visitor  ",
        email: `  ${email}  `,
        message: "  Hello there  ",
      });
      expect(res.status).toBe(201);
      const stored = await ContactMeForm.findOne({ email }).lean();
      expect(stored.name).toBe("Trim Visitor");
      expect(stored.message).toBe("Hello there");
      expect(mockSendGenericContactEmails).toHaveBeenCalled();
    });

    it("silently accepts honeypot spam without DB write or email", async () => {
      const res = await request(app).post("/api/contact").send({
        ...validBody(),
        _hp: "filled",
      });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ success: true, message: "Request received" });
      expect(await ContactMeForm.countDocuments({})).toBe(0);
      expect(mockSendGenericContactEmails).not.toHaveBeenCalled();
    });

    it("rate limits by IP with 429", async () => {
      const ip = "198.51.100.88";
      for (let i = 0; i < 20; i += 1) {
        const res = await request(app)
          .post("/api/contact")
          .set("X-Forwarded-For", ip)
          .send(validBody({ email: `rate.${i}@example.test` }));
        expect(res.status).toBe(201);
      }

      const limited = await request(app)
        .post("/api/contact")
        .set("X-Forwarded-For", ip)
        .send(validBody({ email: "rate.limit@example.test" }));
      expect(limited.status).toBe(429);
      expect(limited.body).toEqual({ error: "Too many requests" });
    });
  });
});