const express = require("express");
const request = require("supertest");

const portfolioDocument = {
  _id: "507f1f77bcf86cd799439099",
  name: "DS",
  testimonials: [
    { name: "Live", review: "Good", rating: 5, email: "live@example.test" },
    { name: "Hidden", review: "Wait", rating: 4, email: "hidden@example.test", approved: false },
  ],
};

jest.mock("mongoose", () => {
  const actual = jest.requireActual("mongoose");
  return {
    ...actual,
    connection: {
      db: {
        collection: () => ({
          findOne: async () => portfolioDocument,
          insertOne: async () => ({}),
          updateOne: async () => ({}),
        }),
      },
    },
  };
});

const dataScientistRoutes = require("../data-scientist/routes/dataScientistRoutes");

const app = express();
app.use(express.json());
app.use("/datascience-portfolio", dataScientistRoutes);

describe("public testimonial exposure (flag-independent)", () => {
  it("GET /datascience-portfolio omits unapproved testimonials and emails", async () => {
    delete process.env.FEATURE_LEGACY_PUBLIC_SUBMISSIONS_HARDENING_ENABLED;
    const res = await request(app).get("/datascience-portfolio/");
    expect(res.status).toBe(200);
    expect(res.body.testimonials).toHaveLength(1);
    expect(res.body.testimonials[0].name).toBe("Live");
    expect(JSON.stringify(res.body)).not.toContain("hidden@example.test");
    expect(JSON.stringify(res.body)).not.toContain("live@example.test");
  });

  it("GET /datascience-portfolio/testimonials matches root filtering", async () => {
    const res = await request(app).get("/datascience-portfolio/testimonials");
    expect(res.status).toBe(200);
    expect(res.body.testimonials).toHaveLength(1);
    expect(res.body.testimonials[0].name).toBe("Live");
    expect(JSON.stringify(res.body)).not.toContain("@example.test");
  });
});