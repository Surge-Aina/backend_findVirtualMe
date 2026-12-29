const express = require("express");
const request = require("supertest");

jest.mock("../portfolio.service", () => {
  const actual = jest.requireActual("../portfolio.service");
  return {
    ...actual,
    getUserPortfolios: jest.fn(),
    assertPortfolioOwner: jest.fn(),
    isPortfolioAdmin: actual.isPortfolioAdmin,
  };
});

jest.mock("../portfolioDraft.service", () => ({
  publishDraft: jest.fn(),
}));

jest.mock("../portfolioVersionDiff.service", () => ({
  diffPortfolioVersions: jest.fn(),
  VersionDiffError: jest.requireActual("../portfolioVersionDiff.service").VersionDiffError,
}));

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
const portfolioDraftService = require("../portfolioDraft.service");
const portfolioVersionDiff = require("../portfolioVersionDiff.service");
const portfolioRoutes = require("../portfolio.routes");

const app = express();
app.use(express.json());
app.use("/api/portfolios", portfolioRoutes);

const PORTFOLIO_ID = "507f1f77bcf86cd799439012";
const PII_NAME = "Jane Doe PII";
const PII_EMAIL = "lead@example.test";
const PII_OBJECT_SNIPPET = "pii-object-VALUE";

const coreFlagSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
const draftsSnapshot = process.env.SITE_DRAFTS_ENABLED;

function castError() {
  const err = new Error(`Cast to ObjectId failed for value "${PII_NAME}" at path "owner"`);
  err.name = "CastError";
  err.path = "owner";
  err.kind = "ObjectId";
  err.value = PII_NAME;
  return err;
}

function validationError() {
  const err = new Error(
    `Portfolio validation failed: email: ${PII_EMAIL}, custom: Cast to string failed for value "{ secret: '${PII_OBJECT_SNIPPET}' }"`
  );
  err.name = "ValidationError";
  err.errors = {
    email: { path: "email", message: `invalid ${PII_EMAIL}` },
    custom: { path: "custom", message: `object ${PII_OBJECT_SNIPPET}` },
  };
  return err;
}

describe("portfolio safe error logging (core)", () => {
  let errorSpy;

  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    portfolioService.assertPortfolioOwner.mockResolvedValue({ ok: true, isOwner: true });
    process.env.SITE_DRAFTS_ENABLED = "true";
    delete process.env.FEATURE_ACCOUNT_TEAMS_ENABLED;
  });

  afterEach(() => {
    errorSpy.mockRestore();
    portfolioService.getUserPortfolios.mockReset();
    portfolioService.assertPortfolioOwner.mockReset();
    portfolioDraftService.publishDraft.mockReset();
    portfolioVersionDiff.diffPortfolioVersions.mockReset();
    if (coreFlagSnapshot === undefined) {
      delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    } else {
      process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = coreFlagSnapshot;
    }
    if (draftsSnapshot === undefined) delete process.env.SITE_DRAFTS_ENABLED;
    else process.env.SITE_DRAFTS_ENABLED = draftsSnapshot;
  });

  it("flag OFF logs the raw error object from getMine", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    portfolioService.getUserPortfolios.mockRejectedValue(castError());
    const res = await request(app).get("/api/portfolios/mine");
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.getMine error:");
    expect(logged[1]).toMatchObject({ name: "CastError", value: PII_NAME });
  });

  it("flag ON omits PII from getMine logged detail", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = "true";
    portfolioService.getUserPortfolios.mockRejectedValue(castError());
    const res = await request(app).get("/api/portfolios/mine");
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.getMine error:");
    expect(JSON.stringify(logged[1])).not.toContain(PII_NAME);
    expect(logged[1]).toMatchObject({ message: "Cast failed", path: "owner", kind: "ObjectId" });
  });

  it("flag OFF logs raw publishDraft message strings", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    const err = validationError();
    portfolioDraftService.publishDraft.mockRejectedValue(err);
    const res = await request(app).post(`/api/portfolios/${PORTFOLIO_ID}/publish`);
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.publishDraft error:");
    expect(logged[1]).toBe(err.message);
    expect(logged[1]).toContain(PII_EMAIL);
    expect(logged[1]).toContain(PII_OBJECT_SNIPPET);
  });

  it("flag ON redacts publishDraft message logs", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = "true";
    portfolioDraftService.publishDraft.mockRejectedValue(validationError());
    const res = await request(app).post(`/api/portfolios/${PORTFOLIO_ID}/publish`);
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.publishDraft error:");
    expect(logged[1]).toBe("Validation failed");
    expect(JSON.stringify(logged[1])).not.toContain(PII_EMAIL);
    expect(JSON.stringify(logged[1])).not.toContain(PII_OBJECT_SNIPPET);
  });

  it("flag OFF logs raw getVersionDiff message strings", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED;
    const err = castError();
    portfolioVersionDiff.diffPortfolioVersions.mockRejectedValue(err);
    const res = await request(app).get(
      `/api/portfolios/${PORTFOLIO_ID}/versions/1/diff`
    );
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.getVersionDiff error");
    expect(logged[1]).toBe(err.message);
    expect(logged[1]).toContain(PII_NAME);
  });

  it("flag ON redacts getVersionDiff message logs", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_CORE_ENABLED = "true";
    portfolioVersionDiff.diffPortfolioVersions.mockRejectedValue(castError());
    const res = await request(app).get(
      `/api/portfolios/${PORTFOLIO_ID}/versions/1/diff`
    );
    expect(res.status).toBe(500);
    const logged = errorSpy.mock.calls.find((c) => c[0] === "portfolio.getVersionDiff error");
    expect(logged[1]).toBe("Cast failed");
    expect(String(logged[1])).not.toContain(PII_NAME);
  });
});