/**
 * When FEATURE_COMPONENT_STATS_ENABLED is exactly "true", the Stats Puck component
 * is registered and stats sections can be added via the component APIs.
 */
function isComponentStatsEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_STATS_ENABLED === "true";
}

module.exports = {
  isComponentStatsEnabled,
};