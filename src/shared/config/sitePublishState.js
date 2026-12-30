/** When FEATURE_SITE_PUBLISH_STATE_ENABLED is exactly "true", expose publish state on status and version reads. */
function isSitePublishStateEnabled(env = process.env) {
  return env.FEATURE_SITE_PUBLISH_STATE_ENABLED === "true";
}

module.exports = {
  isSitePublishStateEnabled,
};