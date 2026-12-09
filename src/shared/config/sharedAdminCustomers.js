function isSharedAdminCustomersModuleEnabled() {
  return process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED === "true";
}

module.exports = {
  isSharedAdminCustomersModuleEnabled,
};