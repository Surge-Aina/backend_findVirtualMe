const { isFeatureComponentCaseStudyEnabled } = require("../featureComponentCaseStudy");

describe("featureComponentCaseStudy config", () => {
  const saved = process.env.FEATURE_COMPONENT_CASE_STUDY_ENABLED;

  afterEach(() => {
    if (saved === undefined) delete process.env.FEATURE_COMPONENT_CASE_STUDY_ENABLED;
    else process.env.FEATURE_COMPONENT_CASE_STUDY_ENABLED = saved;
  });

  it("is enabled only when env is exactly true", () => {
    const offValues = [undefined, "", "false", "TRUE", "1", "yes"];
    for (const value of offValues) {
      const env = { FEATURE_COMPONENT_CASE_STUDY_ENABLED: value };
      if (value === undefined) {
        expect(isFeatureComponentCaseStudyEnabled({})).toBe(false);
      } else {
        expect(isFeatureComponentCaseStudyEnabled(env)).toBe(false);
      }
    }
    expect(
      isFeatureComponentCaseStudyEnabled({ FEATURE_COMPONENT_CASE_STUDY_ENABLED: "true" })
    ).toBe(true);
  });
});