/**
 * When FEATURE_COMPONENT_CASE_STUDY_ENABLED is exactly "true", the CaseStudy Puck component
 * is registered and caseStudy sections can be added via the component APIs.
 */
function isFeatureComponentCaseStudyEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_CASE_STUDY_ENABLED === "true";
}

module.exports = {
  isFeatureComponentCaseStudyEnabled,
};