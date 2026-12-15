/**
 * Re-runnable backfill: populate normalizedEmail / phoneE164 on SharedAdminCustomer.
 * Does not run on app startup — invoke manually when needed.
 *
 * Usage: node scripts/backfillSharedAdminCustomerIdentity.js
 */
require("dotenv").config();
const mongoose = require("mongoose");
const SharedAdminCustomer = require("../src/modules/shared-admin/models/SharedAdminCustomer");
const {
  normalizeCustomerEmail,
  normalizeCustomerPhoneE164,
} = require("../src/modules/shared-admin/customerIdentity");

async function main() {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    console.error(JSON.stringify({ event: "customer_identity_backfill_failed", errorName: "Error", errorCode: "NO_MONGO_URI" }));
    process.exit(1);
  }
  await mongoose.connect(uri);

  const cursor = SharedAdminCustomer.find({}).cursor();
  let updated = 0;
  let skipped = 0;
  let conflicts = 0;

  for await (const doc of cursor) {
    let normalizedEmail = doc.normalizedEmail || "";
    let phoneE164 = doc.phoneE164 || "";
    try {
      if (!normalizedEmail && doc.email) {
        normalizedEmail = normalizeCustomerEmail(doc.email);
      }
      if (!phoneE164 && doc.phone) {
        phoneE164 = normalizeCustomerPhoneE164(doc.phone);
      }
    } catch (_err) {
      skipped += 1;
      continue;
    }
    if (
      normalizedEmail === (doc.normalizedEmail || "") &&
      phoneE164 === (doc.phoneE164 || "")
    ) {
      continue;
    }
    try {
      await SharedAdminCustomer.updateOne(
        { _id: doc._id },
        { $set: { normalizedEmail, phoneE164 } }
      );
      updated += 1;
    } catch (err) {
      if (err?.code === 11000) {
        conflicts += 1;
        console.log(
          JSON.stringify({
            event: "customer_identity_backfill_duplicate",
            customerId: String(doc._id),
            orgId: String(doc.org),
          })
        );
        continue;
      }
      throw err;
    }
  }

  console.log(
    JSON.stringify({
      event: "customer_identity_backfill_complete",
      updated,
      skipped,
      conflicts,
    })
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      event: "customer_identity_backfill_failed",
      errorName: err?.name || "Error",
      errorCode: err?.code,
    })
  );
  process.exit(1);
});