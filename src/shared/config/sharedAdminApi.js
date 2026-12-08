function isSharedAdminApiEnabled() {
  return process.env.SHARED_ADMIN_API_ENABLED === "true";
}

module.exports = {
  isSharedAdminApiEnabled,
};