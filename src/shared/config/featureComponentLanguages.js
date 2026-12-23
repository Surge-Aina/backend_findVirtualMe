/**
 * When FEATURE_COMPONENT_LANGUAGES_ENABLED is exactly "true", the Languages Puck component
 * is registered and languages sections can be added via the component APIs.
 */
function isComponentLanguagesEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_LANGUAGES_ENABLED === "true";
}

module.exports = {
  isComponentLanguagesEnabled,
};