const mongoose = require("mongoose");
const SharedAdminOrder = require("./models/SharedAdminOrder");
const { isSharedAdminOrdersModuleEnabled } = require("../../shared/config/sharedAdminOrders");
const { phoneDigitsMatchE164 } = require("./customerIdentity");

async function linkOrdersToCustomer(orgId, customerDoc) {
  if (!isSharedAdminOrdersModuleEnabled() || !customerDoc) {
    return { linkedCount: 0 };
  }
  const customerId = customerDoc._id;
  const orgObjectId =
    orgId instanceof mongoose.Types.ObjectId ? orgId : new mongoose.Types.ObjectId(String(orgId));
  const email = customerDoc.normalizedEmail || "";
  const phoneE164 = customerDoc.phoneE164 || "";

  const syncFields = {
    customerId,
    customerFirstName: customerDoc.firstName || "",
    customerLastName: customerDoc.lastName || "",
    customerEmail: customerDoc.email || "",
    customerPhone: customerDoc.phone || "",
  };

  let linkedCount = 0;
  if (email) {
    const result = await SharedAdminOrder.updateMany(
      {
        org: orgObjectId,
        customerEmail: email,
        $or: [{ customerId: null }, { customerId: { $exists: false } }],
      },
      { $set: syncFields }
    );
    linkedCount += result.modifiedCount || 0;
    return { linkedCount };
  }

  if (!phoneE164) return { linkedCount: 0 };

  const candidates = await SharedAdminOrder.find({
    org: orgObjectId,
    $or: [{ customerId: null }, { customerId: { $exists: false } }],
    customerPhone: { $ne: "" },
  })
    .select({ _id: 1, customerPhone: 1 })
    .lean();

  const ids = candidates
    .filter((row) => phoneDigitsMatchE164(row.customerPhone, phoneE164))
    .map((row) => row._id);
  if (!ids.length) return { linkedCount: 0 };

  const result = await SharedAdminOrder.updateMany({ _id: { $in: ids } }, { $set: syncFields });
  linkedCount += result.modifiedCount || 0;
  return { linkedCount };
}

async function customerHasOrders(orgId, customerId) {
  const count = await SharedAdminOrder.countDocuments({
    org: orgId,
    customerId,
  });
  return count > 0;
}

module.exports = {
  linkOrdersToCustomer,
  customerHasOrders,
};