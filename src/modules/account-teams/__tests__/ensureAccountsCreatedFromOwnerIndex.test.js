const mongoose = require("mongoose");
const Account = require("../models/Account");
const {
  INDEX_NAME,
  ensureAccountsCreatedFromOwnerIndex,
  isSatisfiedIndex,
} = require("../ensureAccountsCreatedFromOwnerIndex");

async function indexesOnAccounts() {
  return Account.collection.indexes();
}

async function findOwnerIndex() {
  const indexes = await indexesOnAccounts();
  return indexes.find((idx) => idx.name === INDEX_NAME || idx.key?.createdFromOwner === 1);
}

describe("ensureAccountsCreatedFromOwnerIndex", () => {
  const originalFlag = process.env.ACCOUNT_TEAMS_ENABLED;

  beforeEach(async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "true";
    await Account.deleteMany({});
    try {
      const indexes = await Account.collection.indexes();
      for (const idx of indexes) {
        if (idx.name !== "_id_" && idx.key?.createdFromOwner === 1) {
          await Account.collection.dropIndex(idx.name);
        }
      }
    } catch (_err) {
      /* collection may be empty of custom indexes */
    }
  });

  afterAll(() => {
    if (originalFlag === undefined) delete process.env.ACCOUNT_TEAMS_ENABLED;
    else process.env.ACCOUNT_TEAMS_ENABLED = originalFlag;
  });

  it("no-ops when ACCOUNT_TEAMS_ENABLED is false", async () => {
    process.env.ACCOUNT_TEAMS_ENABLED = "false";
    const owner = new mongoose.Types.ObjectId();
    await Account.create({
      name: "Index probe",
      createdBy: owner,
      createdFromOwner: owner,
    });
    const existing = await findOwnerIndex();
    if (existing?.unique) {
      await Account.collection.dropIndex(existing.name);
    }
    const afterDrop = await findOwnerIndex();
    if (!afterDrop) {
      await Account.collection.createIndex(
        { createdFromOwner: 1 },
        { name: INDEX_NAME }
      );
    }
    await ensureAccountsCreatedFromOwnerIndex();
    const idx = await findOwnerIndex();
    expect(idx?.unique).not.toBe(true);
  });

  it("creates a unique sparse index on a fresh accounts collection", async () => {
    await ensureAccountsCreatedFromOwnerIndex();
    const idx = await findOwnerIndex();
    expect(idx).toBeDefined();
    expect(isSatisfiedIndex(idx)).toBe(true);
    const fromMongo = await indexesOnAccounts();
    const row = fromMongo.find((i) => i.name === INDEX_NAME);
    expect(row.unique).toBe(true);
    expect(row.sparse).toBe(true);
  });

  it("upgrades a non-unique createdFromOwner_1 index when there are no duplicates", async () => {
    await Account.collection.createIndex(
      { createdFromOwner: 1 },
      { name: INDEX_NAME, sparse: true }
    );
    const owner = new mongoose.Types.ObjectId();
    await Account.create({
      name: "Workspace",
      createdFromOwner: owner,
      createdBy: owner,
    });

    await ensureAccountsCreatedFromOwnerIndex();
    const idx = await findOwnerIndex();
    expect(isSatisfiedIndex(idx)).toBe(true);
  });

  it("leaves a non-unique index in place when duplicate createdFromOwner values exist", async () => {
    await Account.collection.createIndex(
      { createdFromOwner: 1 },
      { name: INDEX_NAME, sparse: true }
    );
    const shared = new mongoose.Types.ObjectId();
    await Account.create({
      name: "A",
      createdFromOwner: shared,
      createdBy: shared,
    });
    await Account.create({
      name: "B",
      createdFromOwner: shared,
      createdBy: shared,
    });

    await ensureAccountsCreatedFromOwnerIndex();
    const idx = await findOwnerIndex();
    expect(idx?.unique).not.toBe(true);
  });

  it("is idempotent when the index is already unique and sparse", async () => {
    await ensureAccountsCreatedFromOwnerIndex();
    const before = await findOwnerIndex();
    await ensureAccountsCreatedFromOwnerIndex();
    const after = await findOwnerIndex();
    expect(after).toEqual(before);
    expect(isSatisfiedIndex(after)).toBe(true);
  });

  it("never throws when index maintenance fails", async () => {
    const spy = jest.spyOn(mongoose.connection, "collection").mockImplementationOnce(() => {
      throw new Error("mongo unavailable");
    });
    await expect(ensureAccountsCreatedFromOwnerIndex()).resolves.toBeUndefined();
    spy.mockRestore();
  });
});