/**
 * When FEATURE_COMPONENT_BLOG_ENABLED is exactly "true", the Blog Puck component
 * is registered and blog sections can be added via the component APIs.
 */
function isFeatureComponentBlogEnabled() {
  return process.env.FEATURE_COMPONENT_BLOG_ENABLED === "true";
}

module.exports = {
  isFeatureComponentBlogEnabled,
};