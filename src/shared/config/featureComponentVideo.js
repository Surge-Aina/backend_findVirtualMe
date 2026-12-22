/**
 * When FEATURE_COMPONENT_VIDEO_ENABLED is exactly "true", the VideoEmbed Puck component
 * is registered and videoEmbed sections can be added via the component APIs.
 */
function isComponentVideoEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_VIDEO_ENABLED === "true";
}

module.exports = {
  isComponentVideoEnabled,
};