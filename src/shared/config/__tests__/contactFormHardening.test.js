const { isContactFormHardeningEnabled } = require("../contactFormHardening");

describe("contactFormHardening flag", () => {
  it("is false unless FEATURE_CONTACT_FORM_HARDENING_ENABLED is exactly true", () => {
    expect(isContactFormHardeningEnabled({ FEATURE_CONTACT_FORM_HARDENING_ENABLED: "" })).toBe(
      false
    );
    expect(isContactFormHardeningEnabled({})).toBe(false);
    expect(isContactFormHardeningEnabled({ FEATURE_CONTACT_FORM_HARDENING_ENABLED: "TRUE" })).toBe(
      false
    );
    expect(isContactFormHardeningEnabled({ FEATURE_CONTACT_FORM_HARDENING_ENABLED: "true" })).toBe(
      true
    );
  });
});