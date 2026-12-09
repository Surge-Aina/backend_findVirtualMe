function isSharedAdminOrdersModuleEnabled() {
  return String(process.env.SHARED_ADMIN_ORDERS_MODULE_ENABLED || "").toLowerCase() === "true";
}

module.exports = {
  isSharedAdminOrdersModuleEnabled,
};
