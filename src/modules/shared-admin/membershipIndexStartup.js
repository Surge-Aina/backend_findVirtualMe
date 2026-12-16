const AccountMembership = require("../account-teams/models/AccountMembership");

const PARTIAL_INDEX_NAME = "account_1_user_1";

async function ensureMembershipUserPartialUniqueIndex() {
  const collection = AccountMembership.collection;
  const indexes = await collection.indexes();
  const existing = indexes.find((idx) => idx.name === PARTIAL_INDEX_NAME);
  const hasPartial =
    existing?.partialFilterExpression &&
    Object.keys(existing.partialFilterExpression).length > 0;
  if (existing && !hasPartial) {
    await collection.dropIndex(PARTIAL_INDEX_NAME);
  }
  if (!hasPartial) {
    await AccountMembership.syncIndexes();
  }
}

function startMembershipUserPartialUniqueIndex() {
  void ensureMembershipUserPartialUniqueIndex().catch((err) => {
    console.error(
      JSON.stringify({
        event: "shared_admin_membership_user_index_failed",
        errorName: err?.name || "Error",
      })
    );
  });
}

module.exports = {
  ensureMembershipUserPartialUniqueIndex,
  startMembershipUserPartialUniqueIndex,
};