const mongoose = require("mongoose");
const { sendProblem } = require("./problem");

function validateOrgIdParam(req, res, next) {
  const { orgId } = req.params;
  if (!mongoose.isValidObjectId(orgId)) {
    return sendProblem(res, {
      status: 400,
      title: "Bad request",
      detail: "Invalid orgId",
      code: "invalid_org_id",
    });
  }
  return next();
}

function validateMemberIdParam(req, res, next) {
  const { memberId } = req.params;
  if (!mongoose.isValidObjectId(memberId)) {
    return sendProblem(res, {
      status: 400,
      title: "Bad request",
      detail: "Invalid memberId",
      code: "invalid_member_id",
    });
  }
  return next();
}

function validateCustomerIdParam(req, res, next) {
  const { customerId } = req.params;
  if (!mongoose.isValidObjectId(customerId)) {
    return sendProblem(res, {
      status: 400,
      title: "Bad request",
      detail: "Invalid customerId",
      code: "invalid_customer_id",
    });
  }
  return next();
}

function validateInviteIdParam(req, res, next) {
  const { inviteId } = req.params;
  if (!mongoose.isValidObjectId(inviteId)) {
    return sendProblem(res, {
      status: 400,
      title: "Bad request",
      detail: "Invalid inviteId",
      code: "invalid_invite_id",
    });
  }
  return next();
}

function validateOrderIdParam(req, res, next) {
  const { orderId } = req.params;
  if (!mongoose.isValidObjectId(orderId)) {
    return sendProblem(res, {
      status: 400,
      title: "Bad request",
      detail: "Invalid orderId",
      code: "invalid_order_id",
    });
  }
  return next();
}

function validatePaymentIdParam(req, res, next) {
  const { paymentId } = req.params;
  if (!mongoose.isValidObjectId(paymentId)) {
    return sendProblem(res, {
      status: 400,
      title: "Bad request",
      detail: "Invalid paymentId",
      code: "invalid_payment_id",
    });
  }
  return next();
}

module.exports = {
  validateOrgIdParam,
  validateMemberIdParam,
  validateInviteIdParam,
  validateCustomerIdParam,
  validateOrderIdParam,
  validatePaymentIdParam,
};