const mongoose = require("mongoose");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const {
  backfillOrderTimestampsBatch,
  BACKFILL_VERSION,
} = require("../accounting/orderTimestampsBackfill");

describe("orderTimestampsBackfill", () => {
  it("uses createdAt for legacy rows and never updatedAt or boot time", async () => {
    const orgId = new mongoose.Types.ObjectId();
    const createdAt = new Date("2019-05-10T12:00:00.000Z");
    const rewrittenUpdatedAt = new Date("2026-12-16T03:00:00.000Z");
    const doc = await SharedAdminOrder.create({
      org: orgId,
      orderNumber: `LEG-${Date.now()}`,
      status: "cancelled",
      lineItems: [{ name: "X", quantity: 1, unitPriceCents: 100, lineTotalCents: 100 }],
      subtotalCents: 100,
      totalCents: 100,
      createdAt,
      updatedAt: rewrittenUpdatedAt,
      openedAt: null,
      cancelledAt: null,
    });
    const { updated } = await backfillOrderTimestampsBatch();
    expect(updated).toBeGreaterThanOrEqual(1);
    const row = await SharedAdminOrder.findById(doc._id).lean();
    expect(row.openedAt.getTime()).toBe(createdAt.getTime());
    expect(row.cancelledAt.getTime()).toBe(createdAt.getTime());
    expect(row.timestampsDerived).toBe(true);
    expect(row.orderTimestampsBackfillVersion).toBe(BACKFILL_VERSION);
    expect(row.openedAt.getTime()).not.toBe(rewrittenUpdatedAt.getTime());
  });
});