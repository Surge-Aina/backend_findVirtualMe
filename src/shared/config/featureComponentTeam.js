/**
 * When FEATURE_COMPONENT_TEAM_ENABLED is exactly "true", the Team Puck component
 * is registered and team sections can be added via the component APIs.
 */
function isComponentTeamEnabled(env = process.env) {
  return env.FEATURE_COMPONENT_TEAM_ENABLED === "true";
}

module.exports = {
  isComponentTeamEnabled,
};