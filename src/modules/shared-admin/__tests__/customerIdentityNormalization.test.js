const mongoose = require("mongoose");
const SharedAdminCustomer = require("../models/SharedAdminCustomer");
const {
  migrateCustomerIdentityNormalization,
  migrateCollidingStampedIdentities,
  ensureCustomerIdentityIndexes,
  IDENTITY_NORMALIZED_VERSION,
  INDEX_NAMES,
} = require("../customerIdentityNormalization");

describe("customerIdentityNormalization", () => {
  const org = new mongoose.Types.ObjectId();

  beforeEach(async () => {
    await SharedAdminCustomer.deleteMany({});
  });

  it("stamps all legacy rows including no-phone/no-email and flags collisions", async () => {
    const emailOnly = await SharedAdminCustomer.collection.insertOne({
      org,
      firstName: "Email",
      email: "legacy.email@example.test",
      phone: "",
      normalizedEmail: "",
      phoneE164: "",
      status: "active",
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const phoneOnly = await SharedAdminCustomer.collection.insertOne({
      org,
      firstName: "Phone",
      email: "",
      phone: "+14155559001",
      normalizedEmail: "",
      phoneE164: "",
      status: "active",
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const neither = await SharedAdminCustomer.collection.insertOne({
      org,
      firstName: "Neither",
      email: "",
      phone: "",
      status: "active",
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const dupEmail = "dup@example.test";
    await SharedAdminCustomer.collection.insertOne({
      org,
      firstName: "Canon",
      email: dupEmail,
      normalizedEmail: dupEmail,
      phone: "+14155559002",
      phoneE164: "+14155559002",
      status: "active",
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await SharedAdminCustomer.collection.insertOne({
      org,
      firstName: "Dup",
      email: dupEmail,
      normalizedEmail: "",
      status: "active",
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const bulk = [];
    for (let i = 0; i < 1000; i += 1) {
      bulk.push({
        org,
        firstName: `Bulk${i}`,
        email: i % 5 === 0 ? `bulk${i}@example.test` : "",
        phone: i % 7 === 0 ? `+1415555${String(9000 + (i % 100)).padStart(4, "0")}` : "",
        normalizedEmail: "",
        phoneE164: "",
        status: "active",
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    await SharedAdminCustomer.collection.insertMany(bulk);

    await migrateCustomerIdentityNormalization();

    const pending = await SharedAdminCustomer.countDocuments({
      $or: [
        { identityNormalizedVersion: { $exists: false } },
        { identityNormalizedVersion: null },
        { identityNormalizedVersion: { $lt: IDENTITY_NORMALIZED_VERSION } },
      ],
    });
    expect(pending).toBe(0);

    const emailDoc = await SharedAdminCustomer.findById(emailOnly.insertedId).lean();
    expect(emailDoc.normalizedEmail).toBe("legacy.email@example.test");
    expect(emailDoc.identityNormalizedVersion).toBe(IDENTITY_NORMALIZED_VERSION);

    const phoneDoc = await SharedAdminCustomer.findById(phoneOnly.insertedId).lean();
    expect(phoneDoc.phoneE164).toBe("+14155559001");

    const neitherDoc = await SharedAdminCustomer.findById(neither.insertedId).lean();
    expect(neitherDoc.identityNormalizedVersion).toBe(IDENTITY_NORMALIZED_VERSION);

    const flagged = await SharedAdminCustomer.findOne({ firstName: "Dup" }).lean();
    expect(flagged.duplicateOf).toBeTruthy();
  });

  it("flags pre-stamped colliding rows so unique indexes build on boot", async () => {
    const dupEmail = `stamped-dup.${Date.now()}@example.test`;
    const first = await SharedAdminCustomer.create({
      org,
      firstName: "One",
      email: dupEmail,
      normalizedEmail: dupEmail,
      identityNormalizedVersion: IDENTITY_NORMALIZED_VERSION,
      duplicateOf: null,
    });
    await SharedAdminCustomer.create({
      org,
      firstName: "Two",
      email: dupEmail,
      normalizedEmail: dupEmail,
      identityNormalizedVersion: IDENTITY_NORMALIZED_VERSION,
      duplicateOf: null,
    });
    await migrateCollidingStampedIdentities();
    const second = await SharedAdminCustomer.findOne({ org, firstName: "Two" }).lean();
    expect(second.duplicateOf).toEqual(first._id);
    await ensureCustomerIdentityIndexes();
    const indexes = await SharedAdminCustomer.collection.indexes();
    const byName = Object.fromEntries(indexes.map((idx) => [idx.name, idx]));
    expect(byName[INDEX_NAMES.email]?.unique).toBe(true);
  });

  it("creates both unique partial indexes after normalization", async () => {
    await SharedAdminCustomer.create({
      org,
      firstName: "Idx",
      email: "idx@example.test",
      normalizedEmail: "idx@example.test",
      identityNormalizedVersion: IDENTITY_NORMALIZED_VERSION,
    });
    await ensureCustomerIdentityIndexes();
    const indexes = await SharedAdminCustomer.collection.indexes();
    const byName = Object.fromEntries(indexes.map((idx) => [idx.name, idx]));
    expect(byName[INDEX_NAMES.email]?.unique).toBe(true);
    expect(byName[INDEX_NAMES.phone]?.unique).toBe(true);
    expect(byName[INDEX_NAMES.email]?.partialFilterExpression?.duplicateOf).toBe(null);
  });
});