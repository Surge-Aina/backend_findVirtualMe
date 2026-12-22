/**
 * When FEATURE_COMPONENT_PROJECTS_ENABLED is exactly "true", the Projects Puck component
 * is registered and projects sections can be added via the component APIs.
 */
function isComponentProjectsEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_PROJECTS_ENABLED === "true";
}

module.exports = {
  isComponentProjectsEnabled,
};