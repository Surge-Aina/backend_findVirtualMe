const { isComponentProcessEnabled } = require("../featureComponentProcess");

describe("featureComponentProcess config", () => {
  it("is enabled only when env is exactly true", () => {
    const offValues = [undefined, "", "false", "TRUE", "1", "yes"];
    for (const value of offValues) {
      const env = value === undefined ? {} : { FEATURE_COMPONENT_PROCESS_ENABLED: value };
      expect(isComponentProcessEnabled(env)).toBe(false);
    }
    expect(isComponentProcessEnabled({ FEATURE_COMPONENT_PROCESS_ENABLED: "true" })).toBe(true);
  });
});