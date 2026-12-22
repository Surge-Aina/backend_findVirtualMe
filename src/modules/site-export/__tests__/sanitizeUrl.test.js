const { hasForbiddenScheme, sanitizeExportUrl } = require("../sanitizeUrl");

describe("sanitizeExportUrl", () => {
  it("blocks whitespace-obfuscated dangerous schemes", () => {
    expect(hasForbiddenScheme("java\tscript:alert(1)")).toBe(true);
    expect(sanitizeExportUrl("java\tscript:alert(1)")).toBeNull();
    expect(sanitizeExportUrl("  data:text/html,evil  ")).toBeNull();
    expect(sanitizeExportUrl("//cdn.example.test/a.jpg")).toBeNull();
  });

  it("allows safe http(s) URLs for export assets", () => {
    expect(sanitizeExportUrl("https://assets.example.test/projects/demo.png")).toBe(
      "https://assets.example.test/projects/demo.png"
    );
  });
});