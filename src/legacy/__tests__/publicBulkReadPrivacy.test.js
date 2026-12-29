const express = require("express");
const request = require("supertest");
const mongoose = require("mongoose");

const OWNER_A = "owner-a-synthetic";
const OWNER_B = "owner-b-synthetic";
const PUBLIC_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439011");
const PRIVATE_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439022");
const QR_PUBLIC_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439033");
const QR_INACTIVE_ID = new mongoose.Types.ObjectId("507f1f77bcf86cd799439044");

var mockBulkReadStore = {
  handyman: [
    {
      _id: PUBLIC_ID,
      userId: OWNER_A,
      isPublic: true,
      hero: { title: "Public Site" },
      testimonials: [{ name: "Ok", quote: "Yes", email: "hidden@example.test" }],
    },
    {
      _id: PRIVATE_ID,
      userId: OWNER_A,
      isPublic: false,
      hero: { title: "Private Site" },
      testimonials: [],
    },
  ],
  qr: [
    {
      _id: QR_PUBLIC_ID,
      active: true,
      ownerId: OWNER_A,
      title: "Scan me",
      url: "https://example.test/qr",
      portfolio: { id: PUBLIC_ID.toString(), type: "handyman" },
    },
    {
      _id: QR_INACTIVE_ID,
      active: false,
      ownerId: OWNER_A,
      title: "Off",
      url: "https://example.test/off",
    },
  ],
};

function mockFilterHandymanRows(query = {}) {
  let rows = [...mockBulkReadStore.handyman];
  if (query.userId) rows = rows.filter((r) => r.userId === query.userId);
  if (query.isPublic === true) rows = rows.filter((r) => r.isPublic);
  return rows;
}

function mockHandymanFindChain(query = {}) {
  let cap;
  const chain = {
    sort: jest.fn(() => chain),
    limit: jest.fn((n) => {
      cap = n;
      return chain;
    }),
    then(resolve, reject) {
      let rows = mockFilterHandymanRows(query);
      if (typeof cap === "number") rows = rows.slice(0, cap);
      return Promise.resolve(rows).then(resolve, reject);
    },
  };
  return chain;
}

jest.mock("../handyman/models/HandymanTemplate", () => ({
  find: jest.fn((query = {}) => mockHandymanFindChain(query)),
  findById: jest.fn(
    async (id) => mockBulkReadStore.handyman.find((r) => String(r._id) === String(id)) || null
  ),
}));

jest.mock("../../modules/qr-code/qrCode.model", () => {
  const chainLimit = (rows, cap) => ({
    sort: () => ({
      limit: (n) => Promise.resolve(rows.slice(0, n)),
    }),
  });
  return {
    find: jest.fn((filter = {}) => {
      let rows = mockBulkReadStore.qr.filter((r) => r.active === filter.active);
      if (filter.ownerId) rows = rows.filter((r) => r.ownerId === filter.ownerId);
      return chainLimit(rows, 100);
    }),
    findOne: jest.fn(async (filter = {}) => {
      return (
        mockBulkReadStore.qr.find((r) => {
          if (filter._id && String(r._id) !== String(filter._id)) return false;
          if (filter.active === true && !r.active) return false;
          if (filter["portfolio.id"] && r.portfolio?.id !== filter["portfolio.id"]) return false;
          if (filter["portfolio.type"] && r.portfolio?.type !== filter["portfolio.type"]) return false;
          return true;
        }) || null
      );
    }),
  };
});

jest.mock("../../shared/middleware/optionalAuth", () => (req, _res, next) => {
  if (req.headers["x-test-user"]) {
    req.user = { id: req.headers["x-test-user"], role: "customer" };
  }
  if (req.headers["x-test-admin"]) {
    req.user = { id: "admin-user", role: "admin" };
  }
  next();
});

const handymanRoutes = require("../handyman/routes/handymanTemplateRoutes");
const qrRoutes = require("../../modules/qr-code/qrCode.routes");

const app = express();
app.use(express.json());
app.use("/api/handyman-template", handymanRoutes);
app.use("/api/qr-code", qrRoutes);

const flagKey = "FEATURE_PUBLIC_BULK_READ_PRIVACY_ENABLED";

describe("public bulk read privacy", () => {
  const HandymanTemplate = require("../handyman/models/HandymanTemplate");

  beforeEach(() => {
    delete process.env[flagKey];
    jest.clearAllMocks();
  });

  it("flag off: anonymous handyman list query matches legacy find shape", async () => {
    const res = await request(app).get("/api/handyman-template/?userId=owner-a-synthetic");
    expect(res.status).toBe(200);
    expect(HandymanTemplate.find).toHaveBeenCalledWith({ userId: OWNER_A });
    expect(res.body[0].userId).toBe(OWNER_A);
  });

  it("flag on: anonymous list returns only public portfolios without userId", async () => {
    process.env[flagKey] = "true";
    const res = await request(app).get("/api/handyman-template/");
    expect(res.status).toBe(200);
    expect(HandymanTemplate.find).toHaveBeenCalledWith({ isPublic: true });
    expect(res.body).toHaveLength(1);
    expect(res.body[0].hero.title).toBe("Public Site");
    expect(res.body[0].userId).toBeUndefined();
    expect(res.body[0].testimonials[0].email).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain("@example.test");
  });

  it("flag on: signed-in owner lists only own portfolios including private", async () => {
    process.env[flagKey] = "true";
    const res = await request(app)
      .get("/api/handyman-template/")
      .set("x-test-user", OWNER_A);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body.some((p) => p.hero.title === "Private Site")).toBe(true);
  });

  it("flag on: signed-in user asking for another userId gets empty list", async () => {
    process.env[flagKey] = "true";
    const res = await request(app)
      .get(`/api/handyman-template/?userId=${OWNER_B}`)
      .set("x-test-user", OWNER_A);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("flag on: admin list is unrestricted", async () => {
    process.env[flagKey] = "true";
    const res = await request(app).get("/api/handyman-template/").set("x-test-admin", "1");
    expect(res.status).toBe(200);
    expect(HandymanTemplate.find).toHaveBeenCalledWith({});
    expect(res.body.length).toBeGreaterThanOrEqual(2);
  });

  it("flag on: handyman detail by id is unchanged", async () => {
    process.env[flagKey] = "true";
    const res = await request(app).get(`/api/handyman-template/${PUBLIC_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.hero.title).toBe("Public Site");
  });

  it("flag on: public QR list omits ownerId and rejects object query values", async () => {
    process.env[flagKey] = "true";
    const ok = await request(app).get("/api/qr-code/public");
    expect(ok.status).toBe(200);
    expect(ok.body[0].url).toBe("https://example.test/qr");
    expect(ok.body[0].ownerId).toBeUndefined();

    const bad = await request(app).get(
      `/api/qr-code/public/byPortfolio?portfolioId=${PUBLIC_ID}&type%5Bevil%5D=1`
    );
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toContain("evil");
  });
});