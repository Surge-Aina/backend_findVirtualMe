const { isSharedAdminApiEnabled } = require("../../shared/config/sharedAdminApi");
const { sendProblem } = require("./problem");

function sharedAdminApiGate(req, res, next) {
  if (!isSharedAdminApiEnabled()) {
    return sendProblem(res, {
      status: 404,
      title: "Not found",
      code: "not_found",
    });
  }
  return next();
}

module.exports = {
  sharedAdminApiGate,
};