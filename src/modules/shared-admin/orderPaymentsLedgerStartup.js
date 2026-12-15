const { migrateOrderPaymentsLedger } = require("./orderPaymentsLedgerMigration");

function formatMigrationStartupError(err) {
  return {
    event: "shared_admin_order_payments_ledger_migration_failed",
    errorName: err?.name || "Error",
    ...(err?.code != null ? { errorCode: err.code } : {}),
  };
}

function startOrderPaymentsLedgerMigration() {
  void migrateOrderPaymentsLedger().catch((err) => {
    console.error(JSON.stringify(formatMigrationStartupError(err)));
  });
}

module.exports = {
  formatMigrationStartupError,
  startOrderPaymentsLedgerMigration,
};