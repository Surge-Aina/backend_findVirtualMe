const mongoose = require("mongoose");
const User = require("../../../shared/models/User");
const Portfolio = require("../models/Portfolio");
const portfolioService = require("../portfolio.service");
const {
  assertDashboardSectionUrls,
  isUrlFieldKey,
} = require("../sectionUrlValidation.service");

const OWNER_ID = new mongoose.Types.ObjectId();

const snapshot = process.env.FEATURE_SECTION_URL_VALIDATION_ENABLED;

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

function expectInvalidSectionData(fn) {
  try {
    fn();
    throw new Error("expected INVALID_SECTION_DATA");
  } catch (err) {
    expect(err.code).toBe("INVALID_SECTION_DATA");
    expect(err.status).toBe(400);
  }
}

describe("dashboard section URL validation", () => {
  beforeEach(async () => {
    await User.findOneAndUpdate(
      { _id: OWNER_ID },
      {
        username: `urlval_${nonce()}`,
        email: `urlval.${nonce()}@example.test`,
        password: "synthetic-password",
        userKey: `uk_${nonce()}`,
        practiceId: `pid_${nonce()}`,
        role: "customer",
        name: "URL Validation Owner",
      },
      { upsert: true, new: true }
    );
  });

  afterEach(() => {
    if (snapshot === undefined) delete process.env.FEATURE_SECTION_URL_VALIDATION_ENABLED;
    else process.env.FEATURE_SECTION_URL_VALIDATION_ENABLED = snapshot;
  });

  describe("isUrlFieldKey", () => {
    it("matches suffix, explicit, and image URL keys", () => {
      expect(isUrlFieldKey("primaryButtonUrl")).toBe(true);
      expect(isUrlFieldKey("customHref")).toBe(true);
      expect(isUrlFieldKey("githubUrl")).toBe(true);
      expect(isUrlFieldKey("link")).toBe(true);
      expect(isUrlFieldKey("profileImage")).toBe(true);
      expect(isUrlFieldKey("backgroundImage")).toBe(true);
      expect(isUrlFieldKey("logoImage")).toBe(true);
      expect(isUrlFieldKey("src")).toBe(true);
      expect(isUrlFieldKey("image")).toBe(true);
      expect(isUrlFieldKey("title")).toBe(false);
      expect(isUrlFieldKey("description")).toBe(false);
    });
  });

  describe("flag OFF (main parity)", () => {
    beforeEach(() => {
      delete process.env.FEATURE_SECTION_URL_VALIDATION_ENABLED;
    });

    it("allows javascript URLs in hero primaryButtonUrl like main", () => {
      const out = portfolioService.validateSectionData("hero", {
        practiceName: "Clinic",
        primaryButtonUrl: "javascript:alert(1)",
      });
      expect(out.primaryButtonUrl).toBe("javascript:alert(1)");
    });

    it("allows unsafe profileImage javascript URLs like main", () => {
      const out = portfolioService.validateSectionData("hero", {
        practiceName: "Clinic",
        profileImage: "javascript:alert(1)",
      });
      expect(out.profileImage).toBe("javascript:alert(1)");
    });

    it("persists unsafe gallery image url on updateSection", async () => {
      const portfolio = await portfolioService.createPortfolio(OWNER_ID, "healthcare");
      const gallery = portfolio.sections.find((s) => s.type === "gallery");
      await portfolioService.updateSection(portfolio._id, gallery._id, {
        ...gallery.data,
        facilityImages: [{ url: "javascript:alert(1)", caption: "x" }],
      });
      const reloaded = await Portfolio.findById(portfolio._id).lean();
      const row = reloaded.sections.find((s) => String(s._id) === String(gallery._id));
      expect(row.data.facilityImages[0].url).toBe("javascript:alert(1)");
    });
  });

  describe("flag ON", () => {
    beforeEach(() => {
      process.env.FEATURE_SECTION_URL_VALIDATION_ENABLED = "true";
    });

    it.each([
      ["javascript:", "javascript:alert(1)"],
      ["vbscript:", "vbscript:msgbox(1)"],
      ["data html", "data:text/html,<script>"],
      ["protocol-relative", "//evil.test/x"],
      ["encoded traversal", "/.%2e/admin"],
    ])("rejects %s on primaryButtonUrl", (_label, primaryButtonUrl) => {
      expectInvalidSectionData(() =>
        portfolioService.validateSectionData("hero", { practiceName: "C", primaryButtonUrl })
      );
    });

    it("accepts safe URL shapes and clearing values", () => {
      const payload = {
        practiceName: "Clinic",
        primaryButtonUrl: "https://example.test/go",
        secondaryButtonUrl: "#services",
        backgroundImage: "data:image/png;base64,YWJjZA==",
        logoImage: "",
        ctaUrl: "   ",
      };
      const out = portfolioService.validateSectionData("hero", payload);
      expect(out).toMatchObject(payload);

      expect(() =>
        portfolioService.validateSectionData("hero", {
          primaryButtonUrl: "http://example.test",
          secondaryButtonUrl: "mailto:hello@example.test",
        })
      ).not.toThrow();

      expect(() =>
        portfolioService.validateSectionData("hero", { primaryButtonUrl: "tel:+15550001111" })
      ).not.toThrow();

      expect(() =>
        portfolioService.validateSectionData("hero", { primaryButtonUrl: "/docs/v1/guide" })
      ).not.toThrow();
    });

    it("rejects encoded CRLF in mailto and tel", () => {
      expectInvalidSectionData(() =>
        portfolioService.validateSectionData("hero", {
          primaryButtonUrl: "mailto:a%0d%0abcc:x@example.test",
        })
      );
      expectInvalidSectionData(() =>
        portfolioService.validateSectionData("hero", { ctaUrl: "tel:%0a123" })
      );
    });

    it("does not reject non-URL fields that mention javascript", () => {
      const out = portfolioService.validateSectionData("hero", {
        description: "Do not run javascript:alert in the console",
        practiceName: "Clinic",
        primaryButtonUrl: "https://ok.example.test",
      });
      expect(out.description).toContain("javascript:alert");
    });

    it("rejects data:image on non-image keys and accepts raster base64 on image keys", () => {
      const safePng = "data:image/png;base64,YWJjZA==";
      expectInvalidSectionData(() =>
        portfolioService.validateSectionData("hero", {
          primaryButtonUrl: safePng,
        })
      );
      expect(() =>
        portfolioService.validateSectionData("hero", {
          logoImage: safePng,
          backgroundImage: safePng,
          profileImage: safePng,
        })
      ).not.toThrow();
    });

    it.each([
      ["profileImage", { practiceName: "C", profileImage: "javascript:alert(1)" }],
      ["backgroundImage", { practiceName: "C", backgroundImage: "data:text/html,<script>" }],
      ["logoImage", { practiceName: "C", logoImage: "javascript:evil()" }],
    ])("rejects unsafe hero field %s", (_field, payload) => {
      expectInvalidSectionData(() => portfolioService.validateSectionData("hero", payload));
    });

    it("rejects unsafe src and nested image keys", () => {
      expectInvalidSectionData(() =>
        portfolioService.validateSectionData("gallery", {
          facilityImages: [{ url: "https://ok.example.test/1.jpg", src: "javascript:x" }],
        })
      );
      expectInvalidSectionData(() =>
        assertDashboardSectionUrls(
          { items: [{ image: "data:text/html,evil" }] },
          "services"
        )
      );
    });

    it.each([
      ["svg plain", "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"],
      ["svg base64", "data:image/svg+xml;base64,PHN2Zy8+"],
      ["file url", "file:///etc/passwd"],
      ["blob url", "blob:https://example.test/1"],
    ])("rejects %s on logoImage", (_label, logoImage) => {
      expectInvalidSectionData(() =>
        portfolioService.validateSectionData("hero", { practiceName: "C", logoImage })
      );
    });

    it("accepts https and safe paths on image keys", () => {
      expect(() =>
        portfolioService.validateSectionData("hero", {
          logoImage: "https://cdn.example.test/logo.png",
          backgroundImage: "/images/bg.jpg",
        })
      ).not.toThrow();
    });

    it("validates nested url keys in arrays", () => {
      expectInvalidSectionData(() =>
        assertDashboardSectionUrls(
          { facilityImages: [{ url: "//evil.test/pic.jpg" }] },
          "gallery"
        )
      );
      expect(() =>
        assertDashboardSectionUrls(
          { facilityImages: [{ url: "https://cdn.example.test/1.jpg" }] },
          "gallery"
        )
      ).not.toThrow();
    });

    it("blocks unsafe URLs on updateSection", async () => {
      const portfolio = await portfolioService.createPortfolio(OWNER_ID, "healthcare");
      const hero = portfolio.sections.find((s) => s.type === "hero");
      expect(hero).toBeDefined();
      await expect(
        portfolioService.updateSection(portfolio._id, hero._id, {
          ...hero.data,
          primaryButtonUrl: "javascript:evil()",
        })
      ).rejects.toMatchObject({ code: "INVALID_SECTION_DATA", status: 400 });
    });
  });
});