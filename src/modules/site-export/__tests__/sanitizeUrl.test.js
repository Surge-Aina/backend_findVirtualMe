const { hasForbiddenScheme, sanitizeExportUrl, isSafeSameSitePath } = require("../sanitizeUrl");

describe("sanitizeExportUrl", () => {
  it("blocks whitespace-obfuscated dangerous schemes", () => {
    expect(hasForbiddenScheme("java\tscript:alert(1)")).toBe(true);
    expect(sanitizeExportUrl("java\tscript:alert(1)")).toBeNull();
    expect(sanitizeExportUrl("  data:text/html,evil  ")).toBeNull();
    expect(sanitizeExportUrl("//cdn.example.test/a.jpg")).toBeNull();
  });

  it("blocks encoded and mixed-encoding dot traversal in same-site paths", () => {
    for (const bad of [
      "/%2e%2e/private",
      "/.%2e/private",
      "/%2e./x",
      "/.%252e/private",
      "/%252e./x",
      "/..%2fadmin",
      "/foo/%2fbar",
    ]) {
      expect(isSafeSameSitePath(bad)).toBe(false);
      expect(sanitizeExportUrl(bad)).toBeNull();
    }
  });

  it("allows safe same-site paths with encoded dots, queries, and fragments", () => {
    expect(sanitizeExportUrl("/my%2Efile.pdf")).toBe("/my%2Efile.pdf");
    expect(sanitizeExportUrl("/files/%2Efile.pdf")).toBe("/files/%2Efile.pdf");
    expect(sanitizeExportUrl("/docs/v1.2/guide?tab=1")).toBe("/docs/v1.2/guide?tab=1");
    expect(sanitizeExportUrl("/docs/v1.2/guide?tab=1#top")).toBe("/docs/v1.2/guide?tab=1#top");
    expect(isSafeSameSitePath("/docs/v1.2/guide?ref=1&ok=true#section")).toBe(true);
  });

  it("rejects malformed percent-encoding in path segments", () => {
    expect(sanitizeExportUrl("/files/bad%")).toBeNull();
    expect(sanitizeExportUrl("/files/bad%zz/name")).toBeNull();
  });

  it("allows safe http(s) URLs for export assets", () => {
    expect(sanitizeExportUrl("https://assets.example.test/projects/demo.png")).toBe(
      "https://assets.example.test/projects/demo.png"
    );
  });
});