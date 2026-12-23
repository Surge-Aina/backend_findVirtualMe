const { isSectionUrlValidationEnabled } = require("../sectionUrlValidation");

describe("sectionUrlValidation flag", () => {
  it("is false unless FEATURE_SECTION_URL_VALIDATION_ENABLED is exactly true", () => {
    expect(isSectionUrlValidationEnabled({ FEATURE_SECTION_URL_VALIDATION_ENABLED: "" })).toBe(false);
    expect(isSectionUrlValidationEnabled({})).toBe(false);
    expect(isSectionUrlValidationEnabled({ FEATURE_SECTION_URL_VALIDATION_ENABLED: "false" })).toBe(
      false
    );
    expect(isSectionUrlValidationEnabled({ FEATURE_SECTION_URL_VALIDATION_ENABLED: "TRUE" })).toBe(
      false
    );
    expect(isSectionUrlValidationEnabled({ FEATURE_SECTION_URL_VALIDATION_ENABLED: "true" })).toBe(
      true
    );
  });
});