const express = require("express");
const request = require("supertest");

const VENDOR_A = "507f1f77bcf86cd799439011";
const VENDOR_B = "507f1f77bcf86cd799439022";
const PORTFOLIO_ID = "507f1f77bcf86cd799439033";

jest.mock("../../shared/services/emailService", () => ({
  sendDataScientistContactEmails: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../modules/public-api/lifecycleEvents", () => ({
  notifyLeadCaptured: jest.fn(),
  notifyFormSubmitted: jest.fn(),
}));

jest.mock("../data-scientist/models/DataScientistContact", () => ({
  create: jest.fn(),
}));

jest.mock("../data-scientist/models/DataScientistPortfolio", () => ({
  findById: jest.fn(),
}));

jest.mock("../local-vendor/models/Review", () => {
  const ctor = jest.fn().mockImplementation(function Review(doc) {
    Object.assign(this, doc);
    this.save = jest.fn().mockResolvedValue(this);
  });
  return ctor;
});

const testimonialStore = [
  { name: "Legacy", email: "legacy@example.test", review: "Old", rating: 5 },
];

jest.mock("../data-scientist/controllers/dataScientistController", () => {
  const { isLegacyPublicSubmissionsHardeningEnabled } = require("../../shared/config/legacyPublicSubmissionsHardening");
  const passthrough = jest.requireActual("../data-scientist/controllers/dataScientistController");
  return {
    ...passthrough,
    getTestimonials: async (_req, res) => {
      const { publicTestimonialsFromList } = require("../../shared/publicTestimonials");
      res.json({ testimonials: publicTestimonialsFromList([...testimonialStore]) });
    },
    submitTestimonial: async (req, res) => {
      const testimonialData = isLegacyPublicSubmissionsHardeningEnabled()
        ? { ...req.body, approved: false, pending: true }
        : req.body;
      testimonialStore.push(testimonialData);
      res.json({ message: "Testimonial submitted successfully", testimonial: testimonialData });
    },
  };
});

const DataScientistContact = require("../data-scientist/models/DataScientistContact");
const DataScientistPortfolio = require("../data-scientist/models/DataScientistPortfolio");
const Review = require("../local-vendor/models/Review");
const dataScientistRoutes = require("../data-scientist/routes/dataScientistRoutes");
const reviewRoutes = require("../local-vendor/routes/reviewRoutes");
const {
  dsContactIpLimit,
  dsTestimonialIpLimit,
  vendorReviewIpLimit,
} = require("../../shared/middleware/legacyPublicSubmissions");

const app = express();
app.use(express.json());
app.use("/datascience-portfolio", dataScientistRoutes);
app.use("/reviews", reviewRoutes);

const flagKey = "FEATURE_LEGACY_PUBLIC_SUBMISSIONS_HARDENING_ENABLED";
const flagSnapshot = process.env[flagKey];

function contactBody(overrides = {}) {
  return {
    name: "Pat Example",
    email: "visitor@example.test",
    message: "Synthetic hello",
    portfolioId: PORTFOLIO_ID,
    ...overrides,
  };
}

describe("legacy public submissions hardening", () => {
  beforeEach(async () => {
    testimonialStore.length = 0;
    testimonialStore.push({
      name: "Legacy",
      email: "legacy@example.test",
      review: "Old",
      rating: 5,
    });
    DataScientistPortfolio.findById.mockResolvedValue({
      _id: PORTFOLIO_ID,
      email: "owner@example.test",
      name: "Owner",
    });
    DataScientistContact.create.mockResolvedValue({
      _id: "507f1f77bcf86cd799439044",
      createdAt: new Date(),
    });
    await Promise.all([
      dsContactIpLimit?.reset?.(),
      dsTestimonialIpLimit?.reset?.(),
      vendorReviewIpLimit?.reset?.(),
    ]);
  });

  afterEach(async () => {
    if (flagSnapshot === undefined) delete process.env[flagKey];
    else process.env[flagKey] = flagSnapshot;
    await Promise.all([
      dsContactIpLimit?.reset?.(),
      dsTestimonialIpLimit?.reset?.(),
      vendorReviewIpLimit?.reset?.(),
    ]);
  });

  it("flag off: invalid email still reaches legacy controller path", async () => {
    delete process.env[flagKey];
    const res = await request(app).post("/datascience-portfolio/contact").send(contactBody({ email: "bad" }));
    expect(res.status).toBe(201);
    expect(DataScientistContact.create).toHaveBeenCalled();
  });

  it("flag off: public GET still omits unapproved testimonials and email", async () => {
    delete process.env[flagKey];
    testimonialStore.push({
      name: "Pending",
      email: "pending@example.test",
      review: "Wait",
      rating: 5,
      approved: false,
    });
    const res = await request(app).get("/datascience-portfolio/testimonials");
    expect(res.body.testimonials.some((t) => t.name === "Pending")).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain("pending@example.test");
    expect(res.body.testimonials.some((t) => t.name === "Legacy")).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("legacy@example.test");
  });

  describe("flag on", () => {
    beforeEach(() => {
      process.env[flagKey] = "true";
    });

    it("accepts valid contact payload", async () => {
      const res = await request(app).post("/datascience-portfolio/contact").send(contactBody());
      expect(res.status).toBe(201);
    });

    it("rejects invalid contact before writes", async () => {
      DataScientistContact.create.mockClear();
      const evil = "javascript:alert(1)";
      const res = await request(app)
        .post("/datascience-portfolio/contact")
        .send(contactBody({ message: evil, email: "not-email" }));
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).not.toContain(evil);
      expect(DataScientistContact.create).not.toHaveBeenCalled();
    });

    it("stores testimonials unapproved and hides them on GET", async () => {
      const post = await request(app).post("/datascience-portfolio/testimonials").send({
        name: "New",
        email: "new@example.test",
        rating: 5,
        review: "Synthetic review",
      });
      expect(post.status).toBe(200);
      const get = await request(app).get("/datascience-portfolio/testimonials");
      expect(get.body.testimonials.some((t) => t.name === "New")).toBe(false);
      expect(get.body.testimonials.some((t) => t.name === "Legacy")).toBe(true);
    });

    it("vendor review uses URL vendorId even when body overrides", async () => {
      Review.mockClear();
      const res = await request(app)
        .post(`/reviews/${VENDOR_A}`)
        .send({ name: "R", feedback: "Nice", vendorId: VENDOR_B, rating: 4 });
      expect(res.status).toBe(201);
      expect(Review).toHaveBeenCalled();
      const doc = Review.mock.instances[Review.mock.instances.length - 1];
      expect(doc.vendorId).toBe(VENDOR_A);
    });

    it("returns 429 after 20 vendor reviews from one IP", async () => {
      const payload = { name: "R", feedback: "Synthetic" };
      for (let i = 0; i < 20; i += 1) {
        const res = await request(app).post(`/reviews/${VENDOR_A}`).send(payload);
        expect(res.status).toBe(201);
      }
      const blocked = await request(app).post(`/reviews/${VENDOR_A}`).send(payload);
      expect(blocked.status).toBe(429);
    });
  });
});