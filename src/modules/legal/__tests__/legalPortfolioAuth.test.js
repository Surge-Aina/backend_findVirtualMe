jest.mock("../../portfolios/models/Portfolio", () => ({
  findById: jest.fn(),
}));

jest.mock("../../account-teams/accountAccess.service", () => ({
  assertPortfolioMutationAccess: jest.fn(),
}));

jest.mock("../../../../scripts/migratePortfolios", () => ({
  readLegacyPortfolioById: jest.fn(),
}));

const Portfolio = require("../../portfolios/models/Portfolio");
const {
  assertPortfolioMutationAccess,
} = require("../../account-teams/accountAccess.service");
const { readLegacyPortfolioById } = require("../../../../scripts/migratePortfolios");
const { assertLegalWriteForPortfolios } = require("../legalPortfolioAuth");

describe("assertLegalWriteForPortfolios", () => {
  const user = { id: "user-1" };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("allows empty portfolio list for draft policies", async () => {
    const result = await assertLegalWriteForPortfolios(user, []);
    expect(result.ok).toBe(true);
  });

  it("denies when mutation access fails", async () => {
    assertPortfolioMutationAccess.mockResolvedValue({
      ok: false,
      status: 403,
      error: "Forbidden",
    });
    const result = await assertLegalWriteForPortfolios(user, [
      { id: "507f1f77bcf86cd799439011", type: "Portfolio" },
    ]);
    expect(result).toEqual({ ok: false, status: 403, error: "Forbidden" });
  });

  it("allows legacy portfolio owner when unified portfolio is missing", async () => {
    assertPortfolioMutationAccess.mockResolvedValue({
      ok: false,
      status: 404,
      error: "Portfolio not found",
    });
    readLegacyPortfolioById.mockResolvedValue({ owner: "user-1" });
    const result = await assertLegalWriteForPortfolios(user, [
      { id: "507f1f77bcf86cd799439011", type: "ProjectManagerPortfolio" },
    ]);
    expect(result.ok).toBe(true);
  });

  it("checks legacy owner when teams access returns null", async () => {
    assertPortfolioMutationAccess.mockResolvedValue(null);
    Portfolio.findById.mockReturnValue({
      select: () => ({
        lean: async () => ({ owner: "user-1" }),
      }),
    });
    const result = await assertLegalWriteForPortfolios(user, [
      { id: "507f1f77bcf86cd799439011", type: "Portfolio" },
    ]);
    expect(result.ok).toBe(true);
  });
});