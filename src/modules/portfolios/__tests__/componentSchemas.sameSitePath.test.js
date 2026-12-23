const { ComponentConfigError, validateSameSitePath } = require("../models/componentSchemas");

describe("validateSameSitePath encoded traversal", () => {
  const rejectPaths = [
    "/%2e%2e/etc",
    "/%2E%2E/etc",
    "/foo/%2e%2e/bar",
    "/%2e%2e%2fetc",
    "/%252e%252e/private",
    "/..%2fetc",
    "/%2e%2e%5cetc",
  ];

  it.each(rejectPaths)("rejects %s", (value) => {
    expect(() => validateSameSitePath(value, "target")).toThrow(ComponentConfigError);
  });

  it("accepts normal same-site paths", () => {
    expect(() => validateSameSitePath("/files/resume.pdf", "target")).not.toThrow();
    expect(() => validateSameSitePath("/portfolio/case-studies/one", "target")).not.toThrow();
    expect(() => validateSameSitePath("/blog/welcome?ref=qr", "target")).not.toThrow();
    expect(() => validateSameSitePath("/my%2Efile.pdf", "target")).not.toThrow();
  });
});