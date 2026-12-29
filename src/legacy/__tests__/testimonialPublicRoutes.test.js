const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

const TESTIMONIAL_OID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439011");
const CREATED_AT = new Date("2024-01-15T12:00:00.000Z");
const UPDATED_AT = new Date("2024-01-16T12:00:00.000Z");

function mockLeanApprovedRows() {
  return [
    {
      _id: TESTIMONIAL_OID,
      name: "Approved",
      email: "approved@example.test",
      rating: 5,
      review: "Nice",
      isApproved: true,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    },
  ];
}

jest.mock("../data-scientist/models/testimonialModel", () => ({
  find: jest.fn(() => ({
    sort: jest.fn(() => ({
      limit: jest.fn(() => ({
        lean: jest.fn(async () => mockLeanApprovedRows()),
      })),
    })),
  })),
}));

const testimonialRoutes = require("../data-scientist/routes/testimonialRoute");
const { publicTestimonialsFromList } = require("../../shared/publicTestimonials");
const TestimonialModel = jest.requireActual("../data-scientist/models/testimonialModel");

const app = express();
app.use(express.json());
app.use("/testimonials", testimonialRoutes);

/** Reference: same shape main returns before Express JSON serialization. */
function mainStylePublicRows(rows) {
  return publicTestimonialsFromList(rows);
}

describe("legacy /testimonials public routes", () => {
  it("GET / strips reviewer email from approved testimonials", async () => {
    const res = await request(app).get("/testimonials/");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].name).toBe("Approved");
    expect(res.body[0]._id).toBe(TESTIMONIAL_OID.toHexString());
    expect(res.body[0].createdAt).toBe(CREATED_AT.toISOString());
    expect(res.body[0].email).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain("approved@example.test");

    const expected = JSON.parse(JSON.stringify(mainStylePublicRows(mockLeanApprovedRows())));
    expect(res.body).toEqual(expected);
  });

  it("GET /top strips reviewer email and matches main _id serialization", async () => {
    const res = await request(app).get("/testimonials/top");
    expect(res.status).toBe(200);
    expect(res.body[0]._id).toBe(TESTIMONIAL_OID.toHexString());
    expect(res.body[0].createdAt).toBe(CREATED_AT.toISOString());
    expect(JSON.stringify(res.body)).not.toContain("approved@example.test");
    expect(res.body).toEqual(JSON.parse(JSON.stringify(mainStylePublicRows(mockLeanApprovedRows()))));
  });

  it("public scrub keeps mongoose document _id like lean query rows", () => {
    const hydrated = new TestimonialModel({
      _id: TESTIMONIAL_OID,
      name: "Approved",
      email: "approved@example.test",
      rating: 5,
      review: "Nice",
      isApproved: true,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
    const leanExpected = mainStylePublicRows(mockLeanApprovedRows());
    const hydratedPublic = mainStylePublicRows([hydrated]);
    expect(JSON.parse(JSON.stringify(hydratedPublic[0]))).toEqual(
      JSON.parse(JSON.stringify(leanExpected[0]))
    );
  });
});