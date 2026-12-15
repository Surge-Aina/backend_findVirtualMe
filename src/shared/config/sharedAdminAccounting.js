function isSharedAdminAccountingModuleEnabled() {
  return process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED === "true";
}

module.exports = {
  isSharedAdminAccountingModuleEnabled,
};