/**
 * When FEATURE_COMPONENT_CERTIFICATIONS_ENABLED is exactly "true", the Certifications Puck component
 * is registered and certifications sections can be added via the component APIs.
 */
function isComponentCertificationsEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_CERTIFICATIONS_ENABLED === "true";
}

module.exports = {
  isComponentCertificationsEnabled,
};