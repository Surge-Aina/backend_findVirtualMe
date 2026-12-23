const { isSharedAdminAccountingV2Enabled } = require("../../shared/config/sharedAdminAccountingV2");
const { sendProblem } = require("./problem");

function sharedAdminAccountingV2Gate(req, res, next) {
  if (!isSharedAdminAccountingV2Enabled()) {
    return sendProblem(res, {
      status: 404,
      title: "Not found",
      detail: "Accounting v2 is not enabled",
      code: "not_found",
    });
  }
  return next();
}

module.exports = {
  sharedAdminAccountingV2Gate,
};