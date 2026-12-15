/**
 * Re-runnable backfill: set order.customerId from customer email/phone matches.
 * Does not change order snapshot fields. Not run on startup.
 *
 * Usage: node scripts/backfillOrderCustomerLinks.js
 */
require("dotenv").config();
const mongoose = require("mongoose");
const SharedAdminOrder = require("../src/modules/shared-admin/models/SharedAdminOrder");
const { linkOrderToCustomerFromIdentity } = require("../src/modules/shared-admin/orderCustomerLinking");

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error(
      JSON.stringify({
        event: "order_customer_link_backfill_failed",
        errorName: "Error",
        errorCode: "NO_MONGO_URI",
      })
    );
    process.exit(1);
  }
  await mongoose.connect(uri);
  const cursor = SharedAdminOrder.find({
    $or: [{ customerId: null }, { customerId: { $exists: false } }],
  }).cursor();

  let linked = 0;
  let scanned = 0;
  for await (const order of cursor) {
    scanned += 1;
    const result = await linkOrderToCustomerFromIdentity(order.org, order);
    if (result.linked && result.customerId) {
      await SharedAdminOrder.updateOne(
        { _id: order._id },
        { $set: { customerId: new mongoose.Types.ObjectId(String(result.customerId)) } }
      );
      linked += 1;
    }
  }
  console.log(
    JSON.stringify({
      event: "order_customer_link_backfill_complete",
      scanned,
      linked,
    })
  );
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(
      JSON.stringify({
        event: "order_customer_link_backfill_failed",
        errorName: err?.name || "Error",
        errorCode: err?.code,
      })
    );
    process.exit(1);
  });
}

module.exports = { main };