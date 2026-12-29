const {
  pickSummaryFields,
  sanitizeSectionDataAllowlist,
  assertAllowedUrl,
  stripForbiddenDeep,
  assertNoForbiddenKeysDeep,
} = require("../sectionDataAllowlist");
const portfolioService = require("../portfolio.service");

describe("sectionDataAllowlist", () => {
  it("rejects forbidden keys at any depth before writes", () => {
    const polluted = JSON.parse('{"name":"A","__proto__":{"polluted":true}}');
    expect(() => assertNoForbiddenKeysDeep(polluted)).toThrow(/Invalid field key/);
    expect(() => assertNoForbiddenKeysDeep({ items: [{ title: "x", prototype: {} }] })).toThrow(
      /Invalid field key/
    );
  });

  it("drops unknown summary fields and strips proto keys", () => {
    const out = pickSummaryFields({
      name: "Alex",
      extra: "nope",
      __proto__: { polluted: true },
    });
    expect(out).toEqual({ name: "Alex" });
    expect(Object.prototype.polluted).toBeUndefined();
  });

  it("rejects javascript URLs in resumeUrl", () => {
    expect(() => assertAllowedUrl("javascript:alert(1)", "resumeUrl")).toThrow(/Invalid URL/);
  });

  it("allows https resume links", () => {
    expect(assertAllowedUrl("https://example.com/cv.pdf", "resumeUrl")).toBe(
      "https://example.com/cv.pdf"
    );
  });

  it("validateSectionData preserves template-specific hero fields", () => {
    const payload = {
      practiceName: "Care Co",
      backgroundImage: "https://cdn.example.test/bg.jpg",
      logoImage: "https://cdn.example.test/logo.png",
      pageBanner: { enabled: true },
    };
    const out = portfolioService.validateSectionData("hero", payload);
    expect(out.backgroundImage).toBe(payload.backgroundImage);
    expect(out.logoImage).toBe(payload.logoImage);
    expect(out.pageBanner).toMatchObject({ enabled: true });
  });

  it("sanitizeSectionDataAllowlist still caps unknown section payloads for MCP", () => {
    const trimmed = sanitizeSectionDataAllowlist("gallery", {
      facilityImages: Array.from({ length: 150 }, (_, i) => `https://example.com/${i}`),
    });
    expect(trimmed.facilityImages.length).toBeLessThanOrEqual(100);
  });

  it("rejects forbidden top-level keys in section sanitize", () => {
    expect(() =>
      sanitizeSectionDataAllowlist("summary", { name: "A", constructor: { x: 1 } })
    ).toThrow(/Disallowed key/);
  });
});