const express = require("express");
const request = require("supertest");

jest.mock("../data-scientist/models/testimonialModel", () => ({
  find: jest.fn(() => ({
    sort: () => ({
      limit: () => ({
        lean: async () => [
          {
            _id: "507f1f77bcf86cd799439011",
            name: "Approved",
            email: "approved@example.test",
            rating: 5,
            review: "Nice",
            isApproved: true,
            createdAt: new Date("2024-01-15T12:00:00.000Z"),
          },
        ],
      }),
    }),
  })),
}));

const testimonialRoutes = require("../data-scientist/routes/testimonialRoute");

const app = express();
app.use(express.json());
app.use("/testimonials", testimonialRoutes);

describe("legacy /testimonials public routes", () => {
  it("GET / strips reviewer email from approved testimonials", async () => {
    const res = await request(app).get("/testimonials/");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].name).toBe("Approved");
    expect(res.body[0]._id).toBe("507f1f77bcf86cd799439011");
    expect(res.body[0].createdAt).toBe("2024-01-15T12:00:00.000Z");
    expect(res.body[0].email).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain("approved@example.test");
  });

  it("GET /top strips reviewer email", async () => {
    const res = await request(app).get("/testimonials/top");
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain("approved@example.test");
  });
});