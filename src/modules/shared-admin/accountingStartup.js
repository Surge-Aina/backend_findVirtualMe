const { migrateOrderTimestampsBackfill } = require("./accounting/orderTimestampsBackfill");

function startAccountingOrderTimestampBackfill() {
  void migrateOrderTimestampsBackfill().catch((err) => {
    console.error(
      JSON.stringify({
        event: "shared_admin_order_timestamps_backfill_failed",
        errorName: err?.name || "Error",
        ...(err?.code != null ? { errorCode: err.code } : {}),
      })
    );
  });
}

module.exports = { startAccountingOrderTimestampBackfill };