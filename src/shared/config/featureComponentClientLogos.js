/**
 * When FEATURE_COMPONENT_CLIENT_LOGOS_ENABLED is exactly "true", the ClientLogos Puck component
 * is registered and clientLogos sections can be added via the component APIs.
 */
function isComponentClientLogosEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_CLIENT_LOGOS_ENABLED === "true";
}

module.exports = {
  isComponentClientLogosEnabled,
};