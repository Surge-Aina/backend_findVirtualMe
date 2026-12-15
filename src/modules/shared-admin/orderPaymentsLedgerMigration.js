const mongoose = require("mongoose");
const SharedAdminOrder = require("./models/SharedAdminOrder");
const SharedAdminPayment = require("./models/SharedAdminPayment");
const { recomputeOrderPaymentFields, sumActivePaymentAmounts } = require("./orderPaymentState");
const DEFAULT_BATCH = 200;

async function loadPaymentsByOrderIds(orderIds) {
  if (!orderIds.length) return new Map();
  const rows = await SharedAdminPayment.find({ orderId: { $in: orderIds } })
    .sort({ createdAt: 1 })
    .lean();
  const byOrder = new Map();
  for (const row of rows) {
    const key = String(row.orderId);
    if (!byOrder.has(key)) byOrder.set(key, []);
    byOrder.get(key).push(row);
  }
  return byOrder;
}

function legacyBaselineForMigratedOrder(doc) {
  if (doc.status === "completed") {
    return Math.max(0, doc.totalCents || 0);
  }
  if (doc.paymentStatus === "refunded" || doc.paymentStatus === "partiallyRefunded") {
    return Math.max(0, doc.totalCents || 0);
  }
  return null;
}

async function migrateOrderPaymentsLedgerBatch(docs, paymentsByOrder) {
  if (!docs.length) return 0;
  const ops = [];
  for (const doc of docs) {
    const baseline = legacyBaselineForMigratedOrder(doc);
    const setFields = {
      paymentsLedgerVersion: 1,
    };
    if (baseline != null) {
      setFields.legacyPaidBaselineCents = baseline;
    } else if (doc.legacyPaidBaselineCents == null) {
      setFields.legacyPaidBaselineCents = null;
    }

    const payments = paymentsByOrder.get(String(doc._id)) || [];
    setFields.ledgerPaymentTotalCents = sumActivePaymentAmounts(payments);
    const scratch = { ...doc, ...setFields };
    const computed = recomputeOrderPaymentFields(scratch, payments);
    setFields.paymentStatus = computed.paymentStatus;
    setFields.paidTotalCents = computed.paidTotalCents;
    setFields.refundedTotalCents = computed.refundedTotalCents;
    setFields.refundableAmountCents = computed.refundableAmountCents;

    ops.push({
      updateOne: {
        filter: { _id: doc._id, paymentsLedgerVersion: null },
        update: { $set: setFields },
      },
    });
  }
  const result = await SharedAdminOrder.bulkWrite(ops, { ordered: false });
  return result.modifiedCount || 0;
}

/**
 * One-time style backfill: stamp pre-ledger orders so reads never infer paid state on write.
 * Idempotent — only touches orders with paymentsLedgerVersion unset/null.
 */
async function migrateOrderPaymentsLedger({ batchSize = DEFAULT_BATCH } = {}) {
  if (mongoose.connection.readyState !== 1) return { migrated: 0 };

  let migrated = 0;
  let lastId = null;

  for (;;) {
    const query = {
      paymentsLedgerVersion: null,
      $or: [{ legacyPaidBaselineCents: null }, { legacyPaidBaselineCents: { $exists: false } }],
    };
    if (lastId) query._id = { $gt: lastId };
    const docs = await SharedAdminOrder.find(query)
      .sort({ _id: 1 })
      .limit(batchSize)
      .lean();
    if (!docs.length) break;

    const paymentsByOrder = await loadPaymentsByOrderIds(docs.map((doc) => doc._id));
    migrated += await migrateOrderPaymentsLedgerBatch(docs, paymentsByOrder);
    lastId = docs[docs.length - 1]._id;
  }

  if (migrated > 0) {
    console.info(
      JSON.stringify({
        event: "shared_admin_order_payments_ledger_migration",
        migrated,
      })
    );
  }
  return { migrated };
}

module.exports = {
  migrateOrderPaymentsLedger,
  legacyBaselineForMigratedOrder,
};