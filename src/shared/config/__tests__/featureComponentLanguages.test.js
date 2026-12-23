const { isComponentLanguagesEnabled } = require("../featureComponentLanguages");

describe("featureComponentLanguages config", () => {
  it("is enabled only when env is exactly true", () => {
    const offValues = [undefined, "", "false", "TRUE", "1", "yes"];
    for (const value of offValues) {
      const env = value === undefined ? {} : { FEATURE_COMPONENT_LANGUAGES_ENABLED: value };
      expect(isComponentLanguagesEnabled(env)).toBe(false);
    }
    expect(isComponentLanguagesEnabled({ FEATURE_COMPONENT_LANGUAGES_ENABLED: "true" })).toBe(true);
  });
});