const express = require("express");
const request = require("supertest");

jest.mock("../../../shared/services/emailService", () => ({
  sendGenericContactEmails: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../public-api/lifecycleEvents", () => ({
  notifyLeadCaptured: jest.fn(),
  notifyFormSubmitted: jest.fn(),
}));

jest.mock("../contactOwnerResolution", () => ({
  resolveContactDeliveryTarget: jest.fn().mockResolvedValue({
    ok: true,
    portfolioId: "507f1f77bcf86cd799439011",
    portfolioType: "healthcare",
    ownerEmail: "owner@example.test",
    ownerName: "Owner Example",
  }),
}));

const contactMeFormDB = require("../contactMeForm.model");
jest.mock("../contactMeForm.model", () => ({
  create: jest.fn(),
}));

const contactRoutes = require("../contactMeForm.routes");

const app = express();
app.use(express.json());
app.use("/api/contact", contactRoutes);

const PII_EMAIL = "lead@example.test";
const PII_PHONE = "+1-555-123-4567";

function validationError() {
  const err = new Error(`Validation failed for ${PII_EMAIL} and ${PII_PHONE}`);
  err.name = "ValidationError";
  err.errors = {
    email: { path: "email", message: "Invalid", value: PII_EMAIL },
    phone: { path: "phone", message: "Invalid", value: PII_PHONE },
  };
  return err;
}

const envSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED;

describe("contact safe error logging", () => {
  let errorSpy;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    contactMeFormDB.create.mockReset();
    delete process.env.FEATURE_CONTACT_FORM_HARDENING_ENABLED;
    process.env.ADMIN_EMAIL = "admin@example.test";
  });

  afterEach(() => {
    errorSpy.mockRestore();
    if (envSnapshot === undefined) delete process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED;
    else process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED = envSnapshot;
  });

  it("flag OFF logs raw error object in submit catch", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED;
    const err = validationError();
    contactMeFormDB.create.mockRejectedValue(err);

    const res = await request(app).post("/api/contact").send({
      name: "Pat Example",
      email: PII_EMAIL,
      message: "Hello",
    });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, message: "Server error" });
    expect(errorSpy).toHaveBeenCalled();
    const submitCall = errorSpy.mock.calls.find((args) =>
      String(args[0]).includes("Error submitting contact form")
    );
    expect(submitCall[1]).toBe(err);
  });

  it("flag ON redacts ValidationError values from log arguments", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_ENABLED = "true";
    contactMeFormDB.create.mockRejectedValue(validationError());

    const res = await request(app).post("/api/contact").send({
      name: "Pat Example",
      email: PII_EMAIL,
      message: "Hello",
    });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, message: "Server error" });

    const submitCall = errorSpy.mock.calls.find((args) =>
      String(args[0]).includes("Error submitting contact form")
    );
    expect(submitCall[1]).toMatchObject({
      name: "ValidationError",
      fields: ["email", "phone"],
    });
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(PII_EMAIL);
    expect(logged).not.toContain("555-123");
    expect(logged).not.toContain('"value"');
  });
});