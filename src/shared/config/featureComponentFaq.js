/**
 * When FEATURE_COMPONENT_FAQ_ENABLED is exactly "true", the Faq Puck component
 * is registered and FAQ sections can be added via the component APIs.
 */
function isFeatureComponentFaqEnabled() {
  return process.env.FEATURE_COMPONENT_FAQ_ENABLED === "true";
}

module.exports = {
  isFeatureComponentFaqEnabled,
};