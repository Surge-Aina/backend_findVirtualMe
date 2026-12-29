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
      createDomainMapping.mockRejectedValue(new Error("leak owner@secret.test"));
    });

    it("flag off parity: configureCustomDomain logs raw error message", async () => {
      delete process.env[FLAG];
      await domainService.configureCustomDomain(mockReq, mockRes);
      const logged = consoleSpy.mock.calls.find((c) =>
        String(c[0]).includes("Error creating domain mapping")
      );
      expect(logged[1]).toBe("leak owner@secret.test");
    });

    it("flag on: configureCustomDomain redacts emails in error logs", async () => {
      process.env[FLAG] = "true";
      await domainService.configureCustomDomain(mockReq, mockRes);
      const logged = consoleSpy.mock.calls.find((c) =>
        String(c[0]).includes("Error creating domain mapping")
      );
      expect(logged[1]).not.toContain("owner@secret.test");
      expect(logged[1]).toContain("[REDACTED_EMAIL]");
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