const express = require("express");
const request = require("supertest");

jest.mock("../portfolio.service", () => {
  const actual = jest.requireActual("../portfolio.service");
  return {
    ...actual,
    getUserPortfolios: jest.fn(),
    isPortfolioAdmin: actual.isPortfolioAdmin,
  };
});

jest.mock("../../../shared/middleware/auth", () => (req, _res, next) => {
  req.user = {
    _id: "507f1f77bcf86cd799439011",
    id: "507f1f77bcf86cd799439011",
    email: "owner@example.test",
  };
  next();
});

jest.mock("openai", () =>
  jest.fn().mockImplementation(() => ({
    chat: { completions: { create: jest.fn() } },
  }))
);

const portfolioService = require("../portfolio.service");
const portfolioRoutes = require("../portfolio.routes");

const app = express();
app.use(express.json());
app.use("/api/portfolios", portfolioRoutes);

const PII_NAME = "Jane Doe PII";
const coreFlagSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;

function castError() {
  const err = new Error(`Cast to ObjectId failed for value "${PII_NAME}"`);
  err.name = "CastError";
  err.path = "_id";
  err.kind = "ObjectId";
  err.value = PII_NAME;
  return err;
}

describe("portfolio safe error logging (core)", () => {
  let errorSpy;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    portfolioService.getUserPortfolios.mockRejectedValue(castError());
    delete process.env.FEATURE_ACCOUNT_TEAMS_ENABLED;
  });

  afterEach(() => {
    errorSpy.mockRestore();
    portfolioService.getUserPortfolios.mockReset();
    if (coreFlagSnapshot === undefined) {
      delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    } else {
      process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = coreFlagSnapshot;
    }
  });

  it("flag OFF logs the raw error object", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    const res = await request(app).get("/api/portfolios/mine");
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.getMine error:");
    expect(logged[1]).toMatchObject({ name: "CastError", value: PII_NAME });
  });

  it("flag ON omits PII from the logged detail", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = "true";
    const res = await request(app).get("/api/portfolios/mine");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Server error" });

    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.getMine error:");
    expect(JSON.stringify(logged[1])).not.toContain(PII_NAME);
    expect(logged[1]).toMatchObject({ message: "Cast failed", path: "_id", kind: "ObjectId" });
  });
});