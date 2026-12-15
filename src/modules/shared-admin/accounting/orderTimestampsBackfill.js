const SharedAdminOrder = require("../models/SharedAdminOrder");

const BATCH_SIZE = 200;
const BACKFILL_VERSION = 1;

async function backfillOrderTimestampsBatch() {
  const rows = await SharedAdminOrder.find({
    $or: [
      {
        status: { $in: ["open", "completed", "cancelled"] },
        openedAt: null,
      },
      {
        status: "cancelled",
        cancelledAt: null,
      },
    ],
  })
    .sort({ _id: 1 })
    .limit(BATCH_SIZE)
    .lean();
  if (!rows.length) return { updated: 0 };

  let updated = 0;
  for (const row of rows) {
    const set = { orderTimestampsBackfillVersion: BACKFILL_VERSION };
    if (row.status !== "draft" && !row.openedAt) {
      set.openedAt = row.createdAt;
    }
    if (row.status === "cancelled" && !row.cancelledAt) {
      set.cancelledAt = row.updatedAt || row.createdAt;
    }
    await SharedAdminOrder.updateOne({ _id: row._id }, { $set: set });
    updated += 1;
  }
  return { updated };
}

async function migrateOrderTimestampsBackfill() {
  let total = 0;
  let iterations = 0;
  for (;;) {
    const { updated } = await backfillOrderTimestampsBatch();
    total += updated;
    if (!updated) break;
    iterations += 1;
    if (iterations > 5000) break;
  }
  if (total) {
    console.info(
      JSON.stringify({
        event: "shared_admin_order_timestamps_backfill",
        updated: total,
      })
    );
  }
}

module.exports = {
  migrateOrderTimestampsBackfill,
  backfillOrderTimestampsBatch,
  BACKFILL_VERSION,
};