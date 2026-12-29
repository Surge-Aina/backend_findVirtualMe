jest.mock("../DomainRouter.model");
jest.mock("../utils/domainHelpers");
jest.mock("../utils/ownedPortfolioMeta", () => ({
  resolveOwnedPortfolioMeta: jest.fn(),
}));

const DomainRoute = require("../DomainRouter.model");
const { normalizeDomain, getPortfolioMeta } = require("../utils/domainHelpers");
const { resolveOwnedPortfolioMeta } = require("../utils/ownedPortfolioMeta");
const { createDomainMapping } = require("../DomainRouter.service");

const mockUser = {
  _id: "user123",
  portfolios: [{ portfolioId: "port1", portfolioType: "photographer" }],
};

beforeEach(() => {
  jest.clearAllMocks();
  normalizeDomain.mockImplementation((d) => d.toLowerCase());
});

describe("createDomainMapping", () => {
  test("throws if domain is missing", async () => {
    await expect(createDomainMapping({ user: mockUser })).rejects.toThrow("Domain is required");
  });

  test("throws 409 if domain already mapped", async () => {
    DomainRoute.findOne.mockResolvedValue({ domain: "example.com" });

    await expect(
      createDomainMapping({ domain: "example.com", user: mockUser })
    ).rejects.toMatchObject({ message: "Domain already mapped", status: 409 });
  });

  test("throws 403 if user does not own portfolio (legacy path)", async () => {
    DomainRoute.findOne.mockResolvedValue(null);
    getPortfolioMeta.mockReturnValue(null);

    await expect(
      createDomainMapping({
        domain: "example.com",
        user: mockUser,
        portfolioId: "port999",
        allowOwnedPortfolioLookup: false,
      })
    ).rejects.toMatchObject({ message: "You do not own this portfolio", status: 403 });
  });

  test("creates mapping successfully without portfolioId", async () => {
    DomainRoute.findOne.mockResolvedValue(null);
    DomainRoute.create.mockResolvedValue({ domain: "example.com", userId: "user123" });

    const result = await createDomainMapping({ domain: "example.com", user: mockUser });

    expect(DomainRoute.create).toHaveBeenCalledWith(
      expect.objectContaining({ domain: "example.com", userId: "user123" })
    );
    expect(result.domain).toBe("example.com");
  });

  test("creates mapping with portfolioId when user owns it (legacy path)", async () => {
    DomainRoute.findOne.mockResolvedValue(null);
    DomainRoute.create.mockResolvedValue({ domain: "example.com" });
    getPortfolioMeta.mockReturnValue({
      portfolioId: "port1",
      portfolioType: "photographer",
    });

    await createDomainMapping({
      domain: "example.com",
      user: mockUser,
      portfolioId: "port1",
      allowOwnedPortfolioLookup: false,
    });

    expect(resolveOwnedPortfolioMeta).not.toHaveBeenCalled();
    expect(DomainRoute.create).toHaveBeenCalledWith(
      expect.objectContaining({ portfolioId: "port1", portfolioType: "photographer" })
    );
  });

  test("creates mapping with owned-portfolio lookup when flag path enabled", async () => {
    DomainRoute.findOne.mockResolvedValue(null);
    DomainRoute.create.mockResolvedValue({ domain: "example.com" });
    resolveOwnedPortfolioMeta.mockResolvedValue({
      portfolioId: "port1",
      portfolioType: "photographer",
    });

    await createDomainMapping({
      domain: "example.com",
      user: mockUser,
      portfolioId: "port1",
      allowOwnedPortfolioLookup: true,
    });

    expect(getPortfolioMeta).not.toHaveBeenCalled();
    expect(resolveOwnedPortfolioMeta).toHaveBeenCalled();
    expect(DomainRoute.create).toHaveBeenCalledWith(
      expect.objectContaining({ portfolioId: "port1", portfolioType: "photographer" })
    );
  });
});