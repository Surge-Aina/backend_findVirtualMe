const { isSharedAdminApiEnabled } = require("../../shared/config/sharedAdminApi");
const { sendProblem } = require("./problem");

function sharedAdminApiGate(req, res, next) {
  if (!isSharedAdminApiEnabled()) {
    return sendProblem(res, {
      status: 503,
      title: "Service unavailable",
      detail: "Shared admin API is disabled",
      code: "module_disabled",
    });
  }
  return next();
}

module.exports = {
  sharedAdminApiGate,
};