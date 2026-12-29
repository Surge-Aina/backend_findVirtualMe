jest.mock("../../portfolio.service", () => ({
  getPortfolioForViewer: jest.fn(),
  getPublicPortfolios: jest.fn(),
  toggleVisibility: jest.fn(),
  getPortfolio: jest.fn(),
  deletePortfolio: jest.fn(),
}));

const portfolioService = require("../../portfolio.service");
const service = require("../publicPortfolios.service");
const controller = require("../publicPortfolios.controller");

const PII = "leak-me@example.test";
const flagSnapshot = process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;

describe("publicPortfolios safe error logging", () => {
  let logSpy;
  let errorSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
    if (flagSnapshot === undefined) delete process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;
    else process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED = flagSnapshot;
  });

  it("flag off: getPublicPortfolios logs the raw error object (main behavior)", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;
    const err = new Error(`db ${PII}`);
    portfolioService.getPublicPortfolios.mockRejectedValue(err);
    await expect(service.getPublicPortfolios()).rejects.toBe(err);
    expect(logSpy).toHaveBeenCalledWith("getPublicPortfolios Error:", err);
  });

  it("flag off: toggle uses message fallback when message is empty", async () => {
    delete process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED;
    process.env.SITE_DRAFTS_ENABLED = "false";
    portfolioService.toggleVisibility.mockRejectedValue(new Error(""));
    await expect(service.togglePublicPortfolio("pid")).rejects.toThrow();
    expect(errorSpy).toHaveBeenCalledWith("togglePublicPortfolio Error:", "toggle failed");
  });

  it("flag on: public portfolio logs do not include synthetic email", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED = "true";
    const err = new Error(`failure ${PII}`);
    portfolioService.getPublicPortfolios.mockRejectedValue(err);
    await expect(service.getPublicPortfolios()).rejects.toThrow();
    const blob = JSON.stringify(logSpy.mock.calls[0]);
    expect(blob).not.toContain(PII);
  });

  it("flag on: controller getPortfolio log is redacted", async () => {
    process.env.FEATURE_SAFE_ERROR_LOGGING_EMAIL_ENABLED = "true";
    portfolioService.getPortfolioForViewer.mockRejectedValue(new Error(`x ${PII}`));
    const req = {
      params: { type: "agent", id: "507f1f77bcf86cd799439011" },
      user: { _id: "u1" },
    };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await controller.getPortfolio(req, res);
    expect(logSpy).toHaveBeenCalled();
    expect(JSON.stringify(logSpy.mock.calls[0])).not.toContain(PII);
  });
});