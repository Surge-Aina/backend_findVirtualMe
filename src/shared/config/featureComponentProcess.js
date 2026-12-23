/**
 * When FEATURE_COMPONENT_PROCESS_ENABLED is exactly "true", the Process Puck component
 * is registered and process sections can be added via the component APIs.
 */
function isComponentProcessEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_PROCESS_ENABLED === "true";
}

module.exports = {
  isComponentProcessEnabled,
};