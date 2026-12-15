const SharedAdminCustomer = require("./models/SharedAdminCustomer");
const {
  normalizeCustomerEmail,
  normalizeCustomerPhoneE164,
} = require("./customerIdentity");

const BATCH_SIZE = 200;
const CANONICAL = {
  $or: [{ duplicateOf: null }, { duplicateOf: { $exists: false } }],
};

async function migrateCustomerIdentityBatch() {
  const filter = {
    $or: [
      { normalizedEmail: "" },
      { normalizedEmail: { $exists: false } },
      { phoneE164: "" },
      { phoneE164: { $exists: false } },
    ],
  };
  const rows = await SharedAdminCustomer.find(filter).limit(BATCH_SIZE).lean();
  if (!rows.length) return { updated: 0, flagged: 0, skipped: 0, remaining: 0 };

  let updated = 0;
  let flagged = 0;
  let skipped = 0;

  for (const row of rows) {
    let normalizedEmail = row.normalizedEmail || "";
    let phoneE164 = row.phoneE164 || "";
    try {
      if (!normalizedEmail && row.email) {
        normalizedEmail = normalizeCustomerEmail(row.email);
      }
      if (!phoneE164 && row.phone) {
        phoneE164 = normalizeCustomerPhoneE164(row.phone);
      }
    } catch (_err) {
      skipped += 1;
      continue;
    }

  const setFields = {};
    if (normalizedEmail !== (row.normalizedEmail || "")) {
      setFields.normalizedEmail = normalizedEmail;
    }
    if (phoneE164 !== (row.phoneE164 || "")) {
      setFields.phoneE164 = phoneE164;
    }
    if (!Object.keys(setFields).length) continue;

    if (normalizedEmail) {
      const clash = await SharedAdminCustomer.findOne({
        org: row.org,
        normalizedEmail,
        _id: { $ne: row._id },
        ...CANONICAL,
      }).lean();
      if (clash) {
        await SharedAdminCustomer.updateOne(
          { _id: row._id },
          { $set: { ...setFields, duplicateOf: clash._id } }
        );
        flagged += 1;
        continue;
      }
    }
    if (phoneE164) {
      const clash = await SharedAdminCustomer.findOne({
        org: row.org,
        phoneE164,
        _id: { $ne: row._id },
        ...CANONICAL,
      }).lean();
      if (clash) {
        await SharedAdminCustomer.updateOne(
          { _id: row._id },
          { $set: { ...setFields, duplicateOf: clash._id } }
        );
        flagged += 1;
        continue;
      }
    }

    try {
      await SharedAdminCustomer.updateOne({ _id: row._id }, { $set: setFields });
      updated += 1;
    } catch (err) {
      if (err?.code === 11000) {
        flagged += 1;
        continue;
      }
      throw err;
    }
  }

  const remaining = await SharedAdminCustomer.countDocuments(filter);
  return { updated, flagged, skipped, remaining };
}

async function migrateCustomerIdentityNormalization() {
  let totalUpdated = 0;
  let totalFlagged = 0;
  let totalSkipped = 0;
  let batch = 0;
  for (;;) {
    const result = await migrateCustomerIdentityBatch();
    totalUpdated += result.updated;
    totalFlagged += result.flagged;
    totalSkipped += result.skipped;
    if (result.remaining === 0) break;
    batch += 1;
    if (batch > 5000) break;
  }
  if (totalUpdated || totalFlagged || totalSkipped) {
    console.info(
      JSON.stringify({
        event: "shared_admin_customer_identity_normalization",
        updated: totalUpdated,
        flagged: totalFlagged,
        skipped: totalSkipped,
      })
    );
  }
}

const UNIQUE_PARTIAL = {
  $or: [{ duplicateOf: null }, { duplicateOf: { $exists: false } }],
};

async function ensureCustomerIdentityIndexes() {
  try {
    await SharedAdminCustomer.collection.createIndex(
      { org: 1, normalizedEmail: 1 },
      {
        unique: true,
        partialFilterExpression: {
          normalizedEmail: { $type: "string", $gt: "" },
          ...UNIQUE_PARTIAL,
        },
        name: "org_1_normalizedEmail_1_canonical",
      }
    );
    await SharedAdminCustomer.collection.createIndex(
      { org: 1, phoneE164: 1 },
      {
        unique: true,
        partialFilterExpression: {
          phoneE164: { $type: "string", $gt: "" },
          ...UNIQUE_PARTIAL,
        },
        name: "org_1_phoneE164_1_canonical",
      }
    );
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "shared_admin_customer_identity_index_build_failed",
        errorName: err?.name || "Error",
        errorCode: err?.code,
      })
    );
  }
}

module.exports = {
  migrateCustomerIdentityNormalization,
  ensureCustomerIdentityIndexes,
  migrateCustomerIdentityBatch,
};