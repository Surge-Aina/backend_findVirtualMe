jest.mock("../modules/domains/vercel.service", () => ({
  name: "vercel",
  addDomain: jest.fn(),
  verifyDomain: jest.fn(),
  removeDomain: jest.fn(),
}));
jest.mock("../modules/domains/domainProvider", () => ({
  getHostingDomainProvider: jest.fn(() => require("../modules/domains/vercel.service")),
}));
jest.mock("../modules/domains/DomainRouter/DomainRouter.service", () => ({
  createDomainMapping: jest.fn(),
}));
jest.mock("../modules/domains/DomainRouter/DomainRouter.model", () => ({
  deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
}));

const User = require("../shared/models/User");
const { isOnboardingPrivacyHardeningEnabled } = require("../shared/config/onboardingPrivacyHardening");
const {
  scrubMcpSiteToolsResponse,
  scrubMcpSiteContentPayload,
} = require("../modules/public-api/mcpContentScrub");
const domainService = require("../modules/domains/domain.service");
const { createDomainMapping } = require("../modules/domains/DomainRouter/DomainRouter.service");
const vercelService = require("../modules/domains/vercel.service");
const { getHostingDomainProvider } = require("../modules/domains/domainProvider");
const { getMyDomainRoutes } = require("../modules/domains/DomainRouter/DomainRouter.controller");
const DomainRoute = require("../modules/domains/DomainRouter/DomainRouter.model");

const FLAG = "FEATURE_ONBOARDING_PRIVACY_HARDENING_ENABLED";
const flagSnapshot = process.env[FLAG];

describe("onboarding privacy hardening", () => {
  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
    jest.restoreAllMocks();
  });

  it("flag is true only when FEATURE_ONBOARDING_PRIVACY_HARDENING_ENABLED is exactly true", () => {
    expect(isOnboardingPrivacyHardeningEnabled({})).toBe(false);
    expect(isOnboardingPrivacyHardeningEnabled({ [FLAG]: "TRUE" })).toBe(false);
    expect(isOnboardingPrivacyHardeningEnabled({ [FLAG]: "true" })).toBe(true);
  });

  describe("mcpContentScrub", () => {
    const raw = {
      siteId: "507f1f77bcf86cd799439011",
      content: {
        summary: {
          email: "hello@example.test",
          ownerEmail: "owner@secret.test",
          token: "abc",
        },
      },
      themeTokens: { secretApiKey: "hide-me", accent: "#111" },
    };

    it("flag off parity: scrubMcpSiteToolsResponse returns payload unchanged", () => {
      delete process.env[FLAG];
      expect(scrubMcpSiteToolsResponse(raw)).toEqual(raw);
    });

    it("flag on: strips sensitive keys from site tool payloads", () => {
      process.env[FLAG] = "true";
      const scrubbed = scrubMcpSiteContentPayload(raw);
      expect(scrubbed.content.summary.email).toBe("hello@example.test");
      expect(scrubbed.content.summary.ownerEmail).toBeUndefined();
      expect(scrubbed.content.summary.token).toBeUndefined();
      expect(scrubbed.themeTokens.secretApiKey).toBeUndefined();
      expect(scrubbed.themeTokens.accent).toBe("#111");
    });

    it("flag on: scrubs nested create_site site.content", () => {
      process.env[FLAG] = "true";
      const created = scrubMcpSiteToolsResponse({
        site: {
          id: "507f1f77bcf86cd799439011",
          content: {
            contact: { email: "pub@example.test", ownerToken: "x" },
          },
        },
      });
      expect(created.site.content.contact.email).toBe("pub@example.test");
      expect(created.site.content.contact.ownerToken).toBeUndefined();
    });

    it("flag on: covers get_site_content and update_site_settings payload shapes", () => {
      process.env[FLAG] = "true";
      for (const payload of [
        { siteId: "1", content: { summary: { ownerSecret: "z", name: "Alex" } } },
        { siteId: "1", themeTokens: { secretToken: "t" }, title: "Site" },
      ]) {
        const out = scrubMcpSiteToolsResponse(payload);
        expect(JSON.stringify(out)).not.toContain("ownerSecret");
        expect(JSON.stringify(out)).not.toContain("secretToken");
      }
    });
  });

  describe("domain safe logging", () => {
    let mockReq;
    let mockRes;
    let consoleSpy;

    beforeEach(() => {
      consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      mockReq = {
        body: { domain: "example.com", portfolioId: "p1" },
        user: { _id: "user123", id: "user123" },
      };
      mockRes = {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis(),
      };
      createDomainMapping.mockReset();
      vercelService.addDomain.mockReset();
      getHostingDomainProvider.mockImplementation(() => vercelService);
      DomainRoute.deleteOne.mockResolvedValue({ deletedCount: 1 });
    });

    it("flag off parity: configureCustomDomain logs raw error message", async () => {
      delete process.env[FLAG];
      createDomainMapping.mockRejectedValue(new Error("leak owner@secret.test"));
      await domainService.configureCustomDomain(mockReq, mockRes);
      const logged = consoleSpy.mock.calls.find((c) =>
        String(c[0]).includes("Error creating domain mapping")
      );
      expect(logged[1]).toBe("leak owner@secret.test");
    });

    it("flag on: configureCustomDomain redacts emails in error logs", async () => {
      process.env[FLAG] = "true";
      createDomainMapping.mockRejectedValue(new Error("leak owner@secret.test"));
      await domainService.configureCustomDomain(mockReq, mockRes);
      const logged = consoleSpy.mock.calls.find((c) =>
        String(c[0]).includes("Error creating domain mapping")
      );
      expect(logged[1]).not.toContain("owner@secret.test");
      expect(logged[1]).toContain("[REDACTED_EMAIL]");
    });

    it("flag off: outer configureCustomDomain errors log with console.error(err) only", async () => {
      delete process.env[FLAG];
      createDomainMapping.mockResolvedValue(undefined);
      vercelService.addDomain.mockResolvedValue({ verified: true });
      jest.spyOn(User, "updateOne").mockRejectedValueOnce(new Error("boom outer"));
      const outerSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      await domainService.configureCustomDomain(mockReq, mockRes);
      expect(outerSpy.mock.calls.some((c) => c.length === 1 && c[0]?.message === "boom outer")).toBe(
        true
      );
      expect(outerSpy.mock.calls.some((c) => String(c[0]).includes("configureCustomDomain error"))).toBe(
        false
      );
    });

    it("flag off: getMyDomains error logs with console.error(err) only", async () => {
      delete process.env[FLAG];
      const outerSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      const brokenUser = {
        get domains() {
          throw new Error("domains blowup owner@secret.test");
        },
      };
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
      await domainService.getMyDomains({ user: brokenUser }, res);
      expect(outerSpy.mock.calls.some((c) => c.length === 1 && c[0]?.message === "domains blowup owner@secret.test")).toBe(
        true
      );
    });

    it("flag off: domain mapping errors return the provider message in the response", async () => {
      delete process.env[FLAG];
      createDomainMapping.mockRejectedValue(
        Object.assign(new Error("mapping conflict visible"), { status: 409 })
      );
      await domainService.configureCustomDomain(mockReq, mockRes);
      expect(mockRes.status).toHaveBeenCalledWith(409);
      expect(mockRes.json).toHaveBeenCalledWith({ error: "mapping conflict visible" });
    });

    it("flag on: domain mapping 500 returns a generic error message", async () => {
      process.env[FLAG] = "true";
      createDomainMapping.mockRejectedValue(
        Object.assign(new Error("secret mapping leak owner@secret.test"), { status: 500 })
      );
      await domainService.configureCustomDomain(mockReq, mockRes);
      expect(mockRes.status).toHaveBeenCalledWith(500);
      expect(mockRes.json).toHaveBeenCalledWith({ error: "Internal server error" });
    });

    it("flag on: provider failure keeps the original HTTP status code", async () => {
      process.env[FLAG] = "true";
      createDomainMapping.mockResolvedValue(undefined);
      vercelService.addDomain.mockRejectedValue(
        Object.assign(new Error("bad gateway"), { statusCode: 502, body: { secret: "x" } })
      );
      await domainService.configureCustomDomain(mockReq, mockRes);
      expect(mockRes.status).toHaveBeenCalledWith(502);
      expect(mockRes.json.mock.calls[0][0].error).toMatch(/Failed to add domain/);
      expect(mockRes.json.mock.calls[0][0].meta).toBeUndefined();
    });

    it("flag on: provider failure omits raw provider details and meta", async () => {
      process.env[FLAG] = "true";
      const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
      createDomainMapping.mockResolvedValue(undefined);
      vercelService.addDomain.mockRejectedValue(
        Object.assign(new Error("provider leak owner@secret.test"), {
          statusCode: 500,
          body: { error: { message: "provider leak owner@secret.test" }, secret: "raw-meta" },
        })
      );

      await domainService.configureCustomDomain(mockReq, mockRes);
      expect(getHostingDomainProvider()).toBe(vercelService);
      expect(vercelService.addDomain).toHaveBeenCalled();
      const body = mockRes.json.mock.calls[0][0];
      expect(body.error).toMatch(/Failed to add domain/);
      expect(body.details).toBeUndefined();
      expect(body.meta).toBeUndefined();
      expect(body.message).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain("raw-meta");
      expect(logSpy.mock.calls.every((c) => !String(c[0]).includes("sensitive-custom.test"))).toBe(
        true
      );
      const deleteLog = logSpy.mock.calls.find((c) => String(c[0]).includes("Domain mapping deleted"));
      expect(deleteLog[0]).toMatch(/domain_ref=/);
      expect(deleteLog[0]).not.toContain("user123");
    });

    it("flag on: configureCustomDomain info logs use refs not raw domain or user id", async () => {
      process.env[FLAG] = "true";
      const logSpy = jest.spyOn(console, "log").mockImplementation(() => {});
      createDomainMapping.mockResolvedValue(undefined);
      vercelService.addDomain.mockResolvedValue({ verified: true });

      mockReq.body.domain = "brand.example.test";
      jest.spyOn(User, "updateOne").mockResolvedValue({ modifiedCount: 1 });
      jest.spyOn(User, "findByIdAndUpdate").mockResolvedValue({});
      await domainService.configureCustomDomain(mockReq, mockRes);

      const createdLog = logSpy.mock.calls.find((c) => String(c[0]).includes("Domain mapping created"));
      expect(createdLog[0]).toMatch(/domain_ref=/);
      expect(createdLog[0]).not.toContain("brand.example.test");
      expect(createdLog[0]).not.toContain("user123");
      const assocLog = logSpy.mock.calls.find((c) => String(c[0]).includes("Associating domain"));
      expect(assocLog[0]).toMatch(/domain_ref=/);
      expect(assocLog[0]).not.toContain("brand.example.test");
      expect(assocLog[0]).not.toContain("user123");
    });
  });

});

describe("DomainRouter.controller safe logging parity", () => {
  const FLAG = "FEATURE_ONBOARDING_PRIVACY_HARDENING_ENABLED";
  const flagSnapshot = process.env[FLAG];

  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
    jest.restoreAllMocks();
  });

  it("flag off: getMyDomainRoutes logs raw error", async () => {
    delete process.env[FLAG];
    const consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    DomainRoute.find = jest.fn().mockReturnValue({
      sort: () => ({
        lean: () => Promise.resolve([]),
      }),
    });
    User.findById = jest.fn().mockReturnValue({
      select: () => ({
        lean: () => Promise.reject(new Error("fail owner@secret.test")),
      }),
    });

    const mockRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await getMyDomainRoutes({ user: { _id: "u1" } }, mockRes);

    expect(consoleSpy).toHaveBeenCalledWith(
      "Get domain routes error:",
      expect.objectContaining({ message: "fail owner@secret.test" })
    );
  });

  it("flag on: getMyDomainRoutes logs scrubbed message", async () => {
    process.env[FLAG] = "true";
    const consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    DomainRoute.find = jest.fn().mockReturnValue({
      sort: () => ({
        lean: () => Promise.resolve([]),
      }),
    });
    User.findById = jest.fn().mockReturnValue({
      select: () => ({
        lean: () => Promise.reject(new Error("fail owner@secret.test")),
      }),
    });

    const mockRes = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await getMyDomainRoutes({ user: { _id: "u1" } }, mockRes);

    const detail = consoleSpy.mock.calls[0][1];
    expect(detail.message).not.toContain("owner@secret.test");
    expect(detail.message).toContain("[REDACTED_EMAIL]");
  });
});