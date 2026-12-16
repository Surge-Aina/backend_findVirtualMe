const SharedAdminCustomer = require("./models/SharedAdminCustomer");
const {
  normalizeCustomerEmail,
  normalizeCustomerPhoneE164,
} = require("./customerIdentity");

const BATCH_SIZE = 200;
/** Bump when normalization rules change so rows are reprocessed. */
const IDENTITY_NORMALIZED_VERSION = 1;

const CANONICAL = {
  $or: [{ duplicateOf: null }, { duplicateOf: { $exists: false } }],
};

const PENDING_NORMALIZATION_FILTER = {
  $or: [
    { identityNormalizedVersion: { $exists: false } },
    { identityNormalizedVersion: null },
    { identityNormalizedVersion: { $lt: IDENTITY_NORMALIZED_VERSION } },
  ],
};

const INDEX_NAMES = {
  email: "org_1_normalizedEmail_1",
  phone: "org_1_phoneE164_1",
};

async function migrateCustomerIdentityBatch() {
  const rows = await SharedAdminCustomer.find(PENDING_NORMALIZATION_FILTER)
    .sort({ _id: 1 })
    .limit(BATCH_SIZE)
    .lean();
  if (!rows.length) return { updated: 0, flagged: 0, skipped: 0, stamped: 0 };

  let updated = 0;
  let flagged = 0;
  let skipped = 0;

  for (const row of rows) {
    let normalizedEmail = row.normalizedEmail || "";
    let phoneE164 = row.phoneE164 || "";
    let parseFailed = false;
    try {
      if (!normalizedEmail && row.email) {
        normalizedEmail = normalizeCustomerEmail(row.email);
      }
      if (!phoneE164 && row.phone) {
        phoneE164 = normalizeCustomerPhoneE164(row.phone);
      }
    } catch (_err) {
      parseFailed = true;
      skipped += 1;
    }

    const setFields = {
      identityNormalizedVersion: IDENTITY_NORMALIZED_VERSION,
      duplicateOf: row.duplicateOf ?? null,
    };
    if (!parseFailed) {
      if (normalizedEmail !== (row.normalizedEmail || "")) {
        setFields.normalizedEmail = normalizedEmail;
      }
      if (phoneE164 !== (row.phoneE164 || "")) {
        setFields.phoneE164 = phoneE164;
      }
    }

    if (parseFailed) {
      await SharedAdminCustomer.updateOne({ _id: row._id }, { $set: setFields });
      continue;
    }

    if (!setFields.normalizedEmail && !setFields.phoneE164) {
      await SharedAdminCustomer.updateOne({ _id: row._id }, { $set: setFields });
      continue;
    }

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
      if (setFields.normalizedEmail || setFields.phoneE164) updated += 1;
    } catch (err) {
      if (err?.code === 11000) {
        flagged += 1;
        await SharedAdminCustomer.updateOne(
          { _id: row._id },
          { $set: { identityNormalizedVersion: IDENTITY_NORMALIZED_VERSION } }
        );
        continue;
      }
      throw err;
    }
  }

  return { updated, flagged, skipped, stamped: rows.length };
}

async function flagCollidingStampedIdentitiesBatch() {
  const baseMatch = {
    ...CANONICAL,
    identityNormalizedVersion: IDENTITY_NORMALIZED_VERSION,
  };
  let flagged = 0;

  const emailGroups = await SharedAdminCustomer.aggregate([
    { $match: { ...baseMatch, normalizedEmail: { $gt: "" } } },
    {
      $group: {
        _id: { org: "$org", normalizedEmail: "$normalizedEmail" },
        ids: { $push: "$_id" },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $limit: BATCH_SIZE },
  ]);

  for (const group of emailGroups) {
    const sorted = [...group.ids].sort((a, b) => String(a).localeCompare(String(b)));
    const canonicalId = sorted[0];
    for (const dupId of sorted.slice(1)) {
      const res = await SharedAdminCustomer.updateOne(
        { _id: dupId, duplicateOf: null },
        { $set: { duplicateOf: canonicalId } }
      );
      if (res.modifiedCount) flagged += 1;
    }
  }

  const phoneGroups = await SharedAdminCustomer.aggregate([
    { $match: { ...baseMatch, phoneE164: { $gt: "" } } },
    {
      $group: {
        _id: { org: "$org", phoneE164: "$phoneE164" },
        ids: { $push: "$_id" },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
    { $limit: BATCH_SIZE },
  ]);

  for (const group of phoneGroups) {
    const sorted = [...group.ids].sort((a, b) => String(a).localeCompare(String(b)));
    const canonicalId = sorted[0];
    for (const dupId of sorted.slice(1)) {
      const res = await SharedAdminCustomer.updateOne(
        { _id: dupId, duplicateOf: null },
        { $set: { duplicateOf: canonicalId } }
      );
      if (res.modifiedCount) flagged += 1;
    }
  }

  return { flagged, batches: emailGroups.length + phoneGroups.length };
}

async function migrateCollidingStampedIdentities() {
  let totalFlagged = 0;
  let iterations = 0;
  for (;;) {
    const { flagged, batches } = await flagCollidingStampedIdentitiesBatch();
    totalFlagged += flagged;
    if (!batches) break;
    iterations += 1;
    if (iterations > 5000) break;
  }
  if (totalFlagged) {
    console.info(
      JSON.stringify({
        event: "shared_admin_customer_identity_collision_repair",
        flagged: totalFlagged,
      })
    );
  }
}

async function migrateCustomerIdentityNormalization() {
  let totalUpdated = 0;
  let totalFlagged = 0;
  let totalSkipped = 0;
  let totalStamped = 0;
  let batch = 0;
  for (;;) {
    const result = await migrateCustomerIdentityBatch();
    totalUpdated += result.updated;
    totalFlagged += result.flagged;
    totalSkipped += result.skipped;
    totalStamped += result.stamped;
    if (!result.stamped) break;
    batch += 1;
    if (batch > 5000) break;
  }
  if (totalStamped) {
    console.info(
      JSON.stringify({
        event: "shared_admin_customer_identity_normalization",
        stamped: totalStamped,
        updated: totalUpdated,
        flagged: totalFlagged,
        skipped: totalSkipped,
      })
    );
  }
}

async function ensureCustomerIdentityIndexes() {
  const partialDuplicateOf = { duplicateOf: null };
  try {
    await SharedAdminCustomer.createCollection().catch(() => {});
    const existing = await SharedAdminCustomer.collection.indexes().catch(() => []);
    const names = new Set(existing.map((idx) => idx.name));
    for (const legacy of ["org_1_normalizedEmail_1_canonical", "org_1_phoneE164_1_canonical"]) {
      if (names.has(legacy)) {
        await SharedAdminCustomer.collection.dropIndex(legacy).catch(() => {});
      }
    }
    await SharedAdminCustomer.collection.createIndex(
      { org: 1, normalizedEmail: 1 },
      {
        unique: true,
        name: INDEX_NAMES.email,
        partialFilterExpression: {
          normalizedEmail: { $gt: "" },
          ...partialDuplicateOf,
        },
      }
    );
    await SharedAdminCustomer.collection.createIndex(
      { org: 1, phoneE164: 1 },
      {
        unique: true,
        name: INDEX_NAMES.phone,
        partialFilterExpression: {
          phoneE164: { $gt: "" },
          ...partialDuplicateOf,
        },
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

async function dropCustomerIdentityIndexes() {
  const existing = await SharedAdminCustomer.collection.indexes().catch(() => []);
  const names = new Set(existing.map((idx) => idx.name));
  if (names.has(INDEX_NAMES.email)) {
    await SharedAdminCustomer.collection.dropIndex(INDEX_NAMES.email).catch(() => {});
  }
  if (names.has(INDEX_NAMES.phone)) {
    await SharedAdminCustomer.collection.dropIndex(INDEX_NAMES.phone).catch(() => {});
  }
}

module.exports = {
  IDENTITY_NORMALIZED_VERSION,
  INDEX_NAMES,
  migrateCustomerIdentityNormalization,
  migrateCollidingStampedIdentities,
  ensureCustomerIdentityIndexes,
  dropCustomerIdentityIndexes,
  migrateCustomerIdentityBatch,
  flagCollidingStampedIdentitiesBatch,
  PENDING_NORMALIZATION_FILTER,
};