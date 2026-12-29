const express = require("express");
const request = require("supertest");

const portfolioDoc = {
  _id: "507f1f77bcf86cd799439011",
  userId: "owner1",
  hero: { title: "Hi" },
  testimonials: [
    { name: "Live", quote: "Great", email: "live@example.test" },
    { name: "Hidden", quote: "Wait", email: "hidden@example.test", approved: false },
  ],
  toObject() {
    return { ...this };
  },
};

jest.mock("../models/HandymanTemplate", () => {
  const store = { doc: null };
  return {
    findById: jest.fn(async (id) => {
      if (id === "not-found") return null;
      return store.doc;
    }),
    find: jest.fn(() => ({
      sort: jest.fn().mockResolvedValue([portfolioDoc]),
    })),
    findByIdAndUpdate: jest.fn(async (_id, update) => {
      if (!store.doc) return null;
      store.doc = {
        ...store.doc,
        ...update,
        testimonials: update.testimonials ?? store.doc.testimonials,
      };
      return store.doc;
    }),
    __store: store,
  };
});

const HandymanTemplate = require("../models/HandymanTemplate");
const handymanRoutes = require("../routes/handymanTemplateRoutes");

function authHeader() {
  const jwt = require("jsonwebtoken");
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-handyman-public";
  const token = jwt.sign({ id: "owner1", userId: "owner1" }, process.env.JWT_SECRET);
  return { Authorization: `Bearer ${token}` };
}

const app = express();
app.use(express.json());
app.use("/api/handyman-template", handymanRoutes);

describe("handyman public testimonials", () => {
  beforeEach(() => {
    HandymanTemplate.__store.doc = { ...portfolioDoc, testimonials: [...portfolioDoc.testimonials] };
    jest.clearAllMocks();
  });

  it("GET /api/handyman-template/ omits unapproved testimonials and emails", async () => {
    const res = await request(app).get("/api/handyman-template/");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].testimonials).toHaveLength(1);
    expect(res.body[0].testimonials[0].name).toBe("Live");
    expect(JSON.stringify(res.body)).not.toContain("hidden@example.test");
    expect(JSON.stringify(res.body)).not.toContain("live@example.test");
  });

  it("GET by id matches list redaction", async () => {
    const res = await request(app).get(`/api/handyman-template/${portfolioDoc._id}`);
    expect(res.status).toBe(200);
    expect(res.body.testimonials).toHaveLength(1);
    expect(res.body.testimonials[0].name).toBe("Live");
    expect(JSON.stringify(res.body)).not.toContain("@example.test");
  });

  it("owner save after public load preserves hidden testimonials and emails in DB", async () => {
    const publicRes = await request(app).get(`/api/handyman-template/${portfolioDoc._id}`);
    const publicBody = publicRes.body;

    const saveRes = await request(app)
      .put(`/api/handyman-template/${portfolioDoc._id}`)
      .set(authHeader())
      .send({
        ...publicBody,
        testimonials: publicBody.testimonials,
      });

    expect(saveRes.status).toBe(200);
    const saved = HandymanTemplate.__store.doc;
    expect(saved.testimonials).toHaveLength(2);
    const hidden = saved.testimonials.find((t) => t.name === "Hidden");
    expect(hidden.email).toBe("hidden@example.test");
    expect(hidden.approved).toBe(false);
  });
});