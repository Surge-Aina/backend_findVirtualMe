const SharedAdminOrder = require("./models/SharedAdminOrder");

async function customerHasOrders(orgId, customerId) {
  const count = await SharedAdminOrder.countDocuments({
    org: orgId,
    customerId,
  });
  return count > 0;
}

module.exports = {
  customerHasOrders,
};