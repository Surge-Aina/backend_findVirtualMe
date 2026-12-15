function isSharedAdminIntegrationsModuleEnabled() {
  return String(process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED || "").toLowerCase() === "true";
}

module.exports = {
  isSharedAdminIntegrationsModuleEnabled,
};