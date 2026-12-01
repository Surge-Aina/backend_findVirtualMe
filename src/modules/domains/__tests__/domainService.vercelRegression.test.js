jest.mock("../vercel.service", () => ({
  name: "vercel",
  addDomain: jest.fn(),
  verifyDomain: jest.fn(),
  removeDomain: jest.fn(),
  getDomainStatus: jest.fn(),
  getDomainConfig: jest.fn(),
}));
jest.mock("../domainProvider", () => ({
  getHostingDomainProvider: jest.fn(() => require("../vercel.service")),
}));
jest.mock("../DomainRouter/DomainRouter.service", () => ({
  createDomainMapping: jest.fn().mockResolvedValue({ domain: "example.com" }),
}));
jest.mock("../DomainRouter/DomainRouter.model", () => ({
  deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
}));
jest.mock("../../../shared/models/User");

const domainService = require("../domain.service");
const vercelService = require("../vercel.service");
const { getHostingDomainProvider } = require("../domainProvider");
const User = require("../../../shared/models/User");

describe("domainService Vercel regression (DOMAIN_PROVIDER unset)", () => {
  let mockReq;
  let mockRes;

  beforeEach(() => {
    delete process.env.DOMAIN_PROVIDER;
    jest.clearAllMocks();
    getHostingDomainProvider.mockReturnValue(vercelService);

    mockReq = {
      params: {},
      body: {},
      user: { id: "user123", _id: "user123" },
    };
    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
  });

  it("configureCustomDomain matches legacy JSON (instructions.dns, no provider)", async () => {
    vercelService.addDomain.mockResolvedValue({
      verified: false,
      verification: [{ type: "CNAME", value: "cname.vercel-dns.com" }],
    });
    User.findByIdAndUpdate.mockResolvedValue({});

    mockReq.body = { domain: "example.com", portfolioId: "p1" };
    await domainService.configureCustomDomain(mockReq, mockRes);

    expect(mockRes.status).toHaveBeenCalledWith(200);
    expect(mockRes.json).toHaveBeenCalledWith({
      message: "Custom domain configured - please verify DNS settings",
      domain: "example.com",
      portfolioId: "p1",
      status: "pending_verification",
      records: expect.any(Array),
      verification: [{ type: "CNAME", value: "cname.vercel-dns.com" }],
      instructions: {
        dns: "Add CNAME record: example.com -> findvirtual.me",
        verification: "Visit example.com once DNS propagates",
      },
    });
    const body = mockRes.json.mock.calls[0][0];
    expect(body.provider).toBeUndefined();
    expect(body.apexGuidance).toBeUndefined();
  });

  it("verifyDNS failure uses 400 with details only", async () => {
    User.findOne.mockResolvedValue({
      _id: "user123",
      domains: [{ domain: "example.com", status: "pending" }],
    });
    vercelService.verifyDomain.mockResolvedValue({
      verified: false,
      verification: { type: "TXT", name: "_vercel", value: "abc" },
    });
    mockReq.params.domain = "example.com";

    await domainService.verifyDNS(mockReq, mockRes);

    expect(mockRes.status).toHaveBeenCalledWith(400);
    expect(mockRes.json).toHaveBeenCalledWith({
      message: "DNS verification failed",
      details: { type: "TXT", name: "_vercel", value: "abc" },
    });
  });

  it("deleteDomain does not call Vercel removeDomain", async () => {
    User.findById.mockReturnValue({
      select: jest.fn().mockResolvedValue({
        _id: "user123",
        domains: [{ _id: "d1", domain: "fitwithpt.com" }],
      }),
    });
    User.findByIdAndUpdate.mockResolvedValue({
      _id: "user123",
      domains: [],
      email: "a@b.com",
    });

    mockReq.params.domainId = "d1";
    await domainService.deleteDomain(mockReq, mockRes);

    expect(vercelService.removeDomain).not.toHaveBeenCalled();
    expect(mockRes.json.mock.calls[0][0].providerCleanupPending).toBeUndefined();
  });
});