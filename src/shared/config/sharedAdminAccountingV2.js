const { isSharedAdminAccountingModuleEnabled } = require("./sharedAdminAccounting");

function isSharedAdminAccountingV2Enabled() {
  return (
    isSharedAdminAccountingModuleEnabled() &&
    process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED === "true"
  );
}

module.exports = {
  isSharedAdminAccountingV2Enabled,
};