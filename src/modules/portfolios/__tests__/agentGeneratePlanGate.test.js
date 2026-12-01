const express = require("express");
const request = require("supertest");

const TEST_USER_ID = "507f1f77bcf86cd799439011";

jest.mock("openai", () =>
  jest.fn().mockImplementation(() => ({
    chat: {
      completions: {
        create: jest.fn().mockResolvedValue({
          choices: [{ message: { content: "{}" } }],
        }),
      },
    },
  }))
);

jest.mock("../../../shared/middleware/auth", () => (req, _res, next) => {
  req.user = { _id: TEST_USER_ID, id: TEST_USER_ID, email: "agent@example.com" };
  next();
});

const mockGetAiEditingAccess = jest.fn();
jest.mock("../../payments/subscription-access.service", () => ({
  getAiEditingAccess: (...args) => mockGetAiEditingAccess(...args),
  consumeAiEditCredit: jest.fn(),
}));

jest.mock("../agentPortfolioGenerator.service", () => ({
  generateAgentPortfolioFromPrompt: jest.fn().mockResolvedValue({
    portfolio: { template: "agent", _id: "p1" },
    source: "openai",
  }),
}));

const portfolioRoutes = require("../portfolio.routes");

const app = express();
app.use(express.json());
app.use("/api/portfolios", portfolioRoutes);

describe("agent generate plan gate", () => {
  const saved = process.env.AGENT_GENERATE_PLAN_GATE;

  afterEach(() => {
    if (saved === undefined) delete process.env.AGENT_GENERATE_PLAN_GATE;
    else process.env.AGENT_GENERATE_PLAN_GATE = saved;
    mockGetAiEditingAccess.mockReset();
  });

  it("allows generate when gate is off", async () => {
    delete process.env.AGENT_GENERATE_PLAN_GATE;
    const res = await request(app)
      .post("/api/portfolios/agent/generate")
      .send({ prompt: "Build a simple agent portfolio." });
    expect(res.status).toBe(201);
    expect(mockGetAiEditingAccess).not.toHaveBeenCalled();
  });

  it("returns 403 when gate is on without subscription", async () => {
    process.env.AGENT_GENERATE_PLAN_GATE = "true";
    mockGetAiEditingAccess.mockResolvedValue({ hasAccess: false });
    const res = await request(app)
      .post("/api/portfolios/agent/generate")
      .send({ prompt: "Build a simple agent portfolio." });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PREMIUM_REQUIRED");
  });
});