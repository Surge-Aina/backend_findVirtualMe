const mongoose = require("mongoose");
const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");

const INDEX_NAME = "createdFromOwner_1";
const INDEX_SPEC = { createdFromOwner: 1 };
const INDEX_OPTIONS = { unique: true, sparse: true, name: INDEX_NAME, background: true };

function isSatisfiedIndex(index) {
  if (!index || !index.key) return false;
  const key = index.key;
  if (key.createdFromOwner !== 1) return false;
  return index.unique === true && index.sparse === true;
}

function findCreatedFromOwnerIndex(indexes) {
  return (indexes || []).find(
    (idx) => idx.name === INDEX_NAME || idx.key?.createdFromOwner === 1
  );
}

async function countDuplicateCreatedFromOwners(collection) {
  const dupGroups = await collection
    .aggregate([
      { $match: { createdFromOwner: { $ne: null } } },
      { $group: { _id: "$createdFromOwner", count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      {
        $group: {
          _id: null,
          duplicateGroups: { $sum: 1 },
          duplicateAccounts: { $sum: "$count" },
        },
      },
    ])
    .toArray();
  if (!dupGroups.length) {
    return { duplicateGroups: 0, duplicateAccounts: 0 };
  }
  return {
    duplicateGroups: dupGroups[0].duplicateGroups,
    duplicateAccounts: dupGroups[0].duplicateAccounts,
  };
}

async function ensureAccountsCreatedFromOwnerIndex() {
  if (!isAccountTeamsEnabled()) return;
  if (mongoose.connection.readyState !== 1) return;

  try {
    const collection = mongoose.connection.collection("accounts");
    let indexes = await collection.indexes();
    const existing = findCreatedFromOwnerIndex(indexes);

    if (existing && isSatisfiedIndex(existing)) {
      return;
    }

    const dupes = await countDuplicateCreatedFromOwners(collection);
    if (dupes.duplicateGroups > 0) {
      console.warn(
        JSON.stringify({
          event: "accounts_created_from_owner_index_skipped",
          reason: "duplicate_createdFromOwner",
          duplicateGroups: dupes.duplicateGroups,
          duplicateAccounts: dupes.duplicateAccounts,
        })
      );
      return;
    }

    if (existing && !isSatisfiedIndex(existing)) {
      try {
        await collection.dropIndex(existing.name || INDEX_NAME);
      } catch (dropErr) {
        if (dropErr?.codeName !== "IndexNotFound") {
          console.warn(
            JSON.stringify({
              event: "accounts_created_from_owner_index_drop_failed",
              message: dropErr.message,
            })
          );
          return;
        }
      }
    } else if (!existing) {
      const dupIndex = indexes.filter((idx) => idx.key?.createdFromOwner === 1);
      for (const idx of dupIndex) {
        if (idx.name && idx.name !== INDEX_NAME) {
          try {
            await collection.dropIndex(idx.name);
          } catch (_err) {
            /* best effort */
          }
        }
      }
    }

    await collection.createIndex(INDEX_SPEC, INDEX_OPTIONS);
    indexes = await collection.indexes();
    const created = findCreatedFromOwnerIndex(indexes);
    if (!isSatisfiedIndex(created)) {
      console.warn(
        JSON.stringify({
          event: "accounts_created_from_owner_index_verify_failed",
          index: created || null,
        })
      );
    }
  } catch (err) {
    console.warn(
      JSON.stringify({
        event: "accounts_created_from_owner_index_error",
        message: err?.message || String(err),
      })
    );
  }
}

module.exports = {
  INDEX_NAME,
  ensureAccountsCreatedFromOwnerIndex,
  countDuplicateCreatedFromOwners,
  isSatisfiedIndex,
};