const mongoose = require("mongoose");
const Portfolio = require("../../../../portfolios/models/Portfolio");
const User = require("../../../../../shared/models/User");
const { resolveOwnedPortfolioMeta } = require("../ownedPortfolioMeta");

const snapshot = { flag: process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED };

function nonce() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

describe("resolveOwnedPortfolioMeta", () => {
  afterEach(() => {
    if (snapshot.flag === undefined) delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    else process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = snapshot.flag;
  });

  it("returns legacy user.portfolios match first", async () => {
    delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    const portfolioId = new mongoose.Types.ObjectId();
    const user = {
      _id: new mongoose.Types.ObjectId(),
      portfolios: [{ portfolioId, portfolioType: "photographer" }],
    };
    const meta = await resolveOwnedPortfolioMeta(user, String(portfolioId));
    expect(meta).toEqual({
      portfolioId: String(portfolioId),
      portfolioType: "photographer",
    });
  });

  it("flag off: rejects portfolioId arrays and nested arrays like main getPortfolioMeta", async () => {
    delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    const portfolioId = new mongoose.Types.ObjectId();
    const otherId = new mongoose.Types.ObjectId();
    const user = {
      _id: new mongoose.Types.ObjectId(),
      portfolios: [{ portfolioId, portfolioType: "agent" }],
    };
    expect(await resolveOwnedPortfolioMeta(user, [portfolioId, otherId])).toBeNull();
    expect(await resolveOwnedPortfolioMeta(user, [[portfolioId]])).toBeNull();
  });

  it("flag off: ObjectId instances match when string form is in user.portfolios", async () => {
    delete process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED;
    const portfolioId = new mongoose.Types.ObjectId();
    const user = {
      _id: new mongoose.Types.ObjectId(),
      portfolios: [{ portfolioId, portfolioType: "agent" }],
    };
    const fromObjectId = await resolveOwnedPortfolioMeta(user, portfolioId);
    expect(fromObjectId?.portfolioId).toBe(String(portfolioId));
  });

  it("flag on: resolves MCP-created portfolio by owner query", async () => {
    process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = "true";
    const stamp = nonce();
    const owner = await User.create({
      username: `byod_${stamp}`,
      email: `byod.${stamp}@example.test`,
      password: "synthetic-password",
      userKey: `uk_${stamp}`,
      practiceId: `pid_${stamp}`,
      role: "customer",
    });
    const portfolio = await Portfolio.create({
      owner: owner._id,
      template: "agent",
      title: "MCP site",
      sections: [{ type: "hero", order: 0, visible: true, data: {} }],
    });
    const user = { _id: owner._id, portfolios: [] };
    const meta = await resolveOwnedPortfolioMeta(user, String(portfolio._id), {
      allowOwnedPortfolioLookup: true,
    });
    expect(meta.portfolioType).toBe("agent");
    expect(meta.portfolioId).toBe(String(portfolio._id));
  });

  it("flag on: rejects other owners and malformed ids", async () => {
    process.env.FEATURE_BYOD_OWNED_PORTFOLIO_ATTACH_ENABLED = "true";
    const stamp = nonce();
    const owner = await User.create({
      username: `byod2_${stamp}`,
      email: `byod2.${stamp}@example.test`,
      password: "synthetic-password",
      userKey: `uk2_${stamp}`,
      practiceId: `pid2_${stamp}`,
      role: "customer",
    });
    const portfolio = await Portfolio.create({
      owner: owner._id,
      template: "agent",
      title: "Owned",
      sections: [{ type: "hero", order: 0, visible: true, data: {} }],
    });
    const stranger = { _id: new mongoose.Types.ObjectId(), portfolios: [] };
    expect(
      await resolveOwnedPortfolioMeta(stranger, String(portfolio._id), {
        allowOwnedPortfolioLookup: true,
      })
    ).toBeNull();
    expect(
      await resolveOwnedPortfolioMeta({ _id: owner._id, portfolios: [] }, ["bad"], {
        allowOwnedPortfolioLookup: true,
      })
    ).toBeNull();
  });
});