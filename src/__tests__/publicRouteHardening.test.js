const request = require("supertest");
const app = require("../index");

const MALFORMED_ID = "not-a-valid-object-id";
const CAST_LEAK = /Cast to ObjectId/i;

function assertNoMongooseLeak(res) {
  expect(res.status).not.toBe(500);
  const bodyText = JSON.stringify(res.body ?? {});
  expect(bodyText).not.toMatch(CAST_LEAK);
  expect(bodyText).not.toMatch(/SupportForm|HandymanTemplate|LocalVendorPortfolio|UserData/i);
}

describe("public route hardening (invalid ObjectId params)", () => {
  const publicGetCases = [
    ["GET /api/social-links/:portfolioId", `/api/social-links/${MALFORMED_ID}`],
    ["GET /api/qr-codes/public/:id", `/api/qr-codes/public/${MALFORMED_ID}`],
    ["GET /qrCode/public/:id", `/qrCode/public/${MALFORMED_ID}`],
    ["GET /api/handyman-template/:id", `/api/handyman-template/${MALFORMED_ID}`],
    ["GET /api/portfolios/public/:type/:id", `/api/portfolios/public/healthcare/${MALFORMED_ID}`],
    ["GET /portfolio/id/:id", `/portfolio/id/${MALFORMED_ID}`],
    ["GET /api/portfolio/id/:id", `/api/portfolio/id/${MALFORMED_ID}`],
    ["GET /api/portfolios/:id", `/api/portfolios/${MALFORMED_ID}`],
    ["GET /vendor/:vendorId", `/vendor/${MALFORMED_ID}`],
    ["GET /vendor/:vendorId/full", `/vendor/${MALFORMED_ID}/full`],
    ["GET /banner/:vendorId", `/banner/${MALFORMED_ID}`],
    ["GET /about/:vendorId", `/about/${MALFORMED_ID}`],
    ["GET /menu/:vendorId", `/menu/${MALFORMED_ID}`],
    ["GET /menu/:vendorId/categories", `/menu/${MALFORMED_ID}/categories`],
    ["GET /gallery/:vendorId", `/gallery/${MALFORMED_ID}`],
    ["GET /reviews/:vendorId", `/reviews/${MALFORMED_ID}`],
    ["GET /tagged/:vendorId", `/tagged/${MALFORMED_ID}`],
    ["GET /tagged/:vendorId/:imageId", `/tagged/${MALFORMED_ID}/${MALFORMED_ID}`],
    ["GET /healthcare/publicPortfolios/Healthcare/:id", `/healthcare/publicPortfolios/Healthcare/${MALFORMED_ID}`],
  ];

  it.each(publicGetCases)("%s returns 400 or 404 without CastError leaks", async (_label, path) => {
    const res = await request(app).get(path);
    expect([400, 404]).toContain(res.status);
    assertNoMongooseLeak(res);
  });

  it("GET /api/qr-codes/public/byPortfolio rejects malformed portfolioId query", async () => {
    const res = await request(app).get("/api/qr-codes/public/byPortfolio").query({
      portfolioId: MALFORMED_ID,
      type: "healthcare",
    });
    expect(res.status).toBe(400);
    assertNoMongooseLeak(res);
  });

  it("POST /api/handyman/inquiries rejects malformed portfolioId and templateId", async () => {
    const badPortfolio = await request(app).post("/api/handyman/inquiries").send({
      portfolioId: MALFORMED_ID,
      name: "Pat Visitor",
      email: "pat.visitor@example.test",
      message: "Hello",
    });
    expect(badPortfolio.status).toBe(400);
    assertNoMongooseLeak(badPortfolio);

    const badTemplate = await request(app).post("/api/handyman/inquiries").send({
      templateId: MALFORMED_ID,
      name: "Pat Visitor",
      email: "pat.visitor@example.test",
      message: "Hello",
    });
    expect(badTemplate.status).toBe(400);
    assertNoMongooseLeak(badTemplate);
  });
});

describe("POST /api/support mass-assignment hardening", () => {
  const attackerFields = {
    status: "Completed",
    priority: "High",
    ticketID: "T99999",
    replies: ["injected"],
    userId: "507f1f77bcf86cd799439011",
    userStatus: "Logged In User",
    _id: "507f1f77bcf86cd799439012",
  };

  const basePayload = {
    name: "Support User",
    email: "support.user@example.test",
    phone: "555-0100",
    requestType: "Billing",
    portfolioId: "portfolio-label",
    message: "Synthetic support message for @example.test",
    ...attackerFields,
  };

  it("POST /api/support ignores privileged fields on create", async () => {
    const res = await request(app).post("/api/support").send(basePayload);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("New");
    expect(res.body.priority).toBe("Normal");
    expect(res.body.ticketID).not.toBe("T99999");
    expect(res.body.replies).toEqual([]);
    expect(res.body.userStatus).toBe("Guest User");
    expect(res.body.userId).toBeNull();
  });

  it("POST /api/support/with-email ignores privileged fields on create", async () => {
    const res = await request(app).post("/api/support/with-email").send(basePayload);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("New");
    expect(res.body.priority).toBe("Normal");
    expect(res.body.ticketID).not.toBe("T99999");
    expect(res.body.replies).toEqual([]);
    expect(res.body.userStatus).toBe("Guest User");
    expect(res.body.userId).toBeNull();
  });

  it("returns 400 for malformed 24-char portfolioId on support create", async () => {
    const res = await request(app)
      .post("/api/support")
      .send({
        ...basePayload,
        portfolioId: "507f1f77bcf86cd79943901",
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/portfolio identifier/i);
  });
});

describe("domain pricecheck validation", () => {
  it("returns 400 for invalid domain (not 500)", async () => {
    const res = await request(app).get("/api/payments/domain-pricecheck/notadomain");
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Invalid domain");
    assertNoMongooseLeak(res);
  });
});