const mongoose = require("mongoose");
const { isSharedAdminCustomersModuleEnabled } = require("../../shared/config/sharedAdminCustomers");
const {
  normalizeCustomerEmail,
  normalizeCustomerPhoneE164,
} = require("./customerIdentity");

const CANONICAL_FILTER = {
  $or: [{ duplicateOf: null }, { duplicateOf: { $exists: false } }],
};

function resolveCollections(orderDoc) {
  const nativeDb = orderDoc?.db?.db;
  const SharedAdminCustomer = require("./models/SharedAdminCustomer");
  const SharedAdminOrder = require("./models/SharedAdminOrder");
  if (nativeDb) {
    return {
      customers: nativeDb.collection(SharedAdminCustomer.collection.name),
      orders: nativeDb.collection(SharedAdminOrder.collection.name),
    };
  }
  return {
    customers: SharedAdminCustomer.collection,
    orders: SharedAdminOrder.collection,
  };
}

async function findCustomerForOrder(orgId, orderDoc) {
  const { customers: coll } = resolveCollections(orderDoc);
  const org =
    orgId instanceof mongoose.Types.ObjectId
      ? orgId
      : new mongoose.Types.ObjectId(String(orgId));
  let customer = null;
  if (orderDoc.customerEmail) {
    try {
      const normalizedEmail = normalizeCustomerEmail(orderDoc.customerEmail);
      customer = await coll.findOne({
        org,
        normalizedEmail,
        ...CANONICAL_FILTER,
      });
      if (customer?.duplicateOf) customer = null;
    } catch (_err) {
      customer = null;
    }
  }
  if (!customer && orderDoc.customerPhone) {
    try {
      const phoneE164 = normalizeCustomerPhoneE164(orderDoc.customerPhone);
      customer = await coll.findOne({
        org,
        phoneE164,
        ...CANONICAL_FILTER,
      });
      if (customer?.duplicateOf) customer = null;
    } catch (_err) {
      customer = null;
    }
  }
  return customer;
}

/** Sets order.customerId when empty; never changes snapshot fields. */
async function linkOrderToCustomerFromIdentity(orgId, orderDoc) {
  if (!isSharedAdminCustomersModuleEnabled() || !orderDoc) return { linked: false };
  if (orderDoc.customerId) return { linked: false };

  const customer = await findCustomerForOrder(orgId, orderDoc);
  if (!customer) return { linked: false };

  const { orders: orderColl } = resolveCollections(orderDoc);
  const orderId =
    orderDoc._id instanceof mongoose.Types.ObjectId
      ? orderDoc._id
      : new mongoose.Types.ObjectId(String(orderDoc._id));
  const orderOrg =
    orderDoc.org instanceof mongoose.Types.ObjectId
      ? orderDoc.org
      : new mongoose.Types.ObjectId(String(orderDoc.org));
  await orderColl.updateOne(
    {
      _id: orderId,
      org: orderOrg,
      $or: [{ customerId: null }, { customerId: { $exists: false } }],
    },
    { $set: { customerId: customer._id } }
  );
  return { linked: true, customerId: String(customer._id) };
}

async function linkOrderOnSave(orderDoc) {
  if (!orderDoc?.isModified?.("customerEmail") && !orderDoc?.isModified?.("customerPhone") && !orderDoc.isNew) {
    return;
  }
  await linkOrderToCustomerFromIdentity(orderDoc.org, orderDoc);
}

async function customerHasOrders(orgId, customerId) {
  const { orders: orderColl } = resolveCollections({});
  const count = await orderColl.countDocuments({
    org: orgId,
    customerId,
  });
  return count > 0;
}

module.exports = {
  findCustomerForOrder,
  linkOrderToCustomerFromIdentity,
  linkOrderOnSave,
  customerHasOrders,
};