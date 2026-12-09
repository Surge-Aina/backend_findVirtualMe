const PROBLEM_BASE = "https://findvirtual.me/problems";
const { redactPiiForLog } = require("./sharedAdminPii");

function sendProblem(res, { status, title, detail, code = "error" }) {
  res
    .status(status)
    .type("application/problem+json")
    .json({
      type: `${PROBLEM_BASE}/${code}`,
      title,
      status,
      ...(detail ? { detail } : {}),
      code,
    });
}

function fromServiceError(res, err, { notFoundTitle = "Not found", req } = {}) {
  const status = err.status || 500;
  if (status === 403) {
    return sendProblem(res, { status: 403, title: "Forbidden", detail: err.message, code: "forbidden" });
  }
  if (status === 404) {
    return sendProblem(res, { status: 404, title: notFoundTitle, detail: err.message, code: "not_found" });
  }
  if (status === 400) {
    return sendProblem(res, { status: 400, title: "Bad request", detail: err.message, code: "bad_request" });
  }
  if (status === 409) {
    const code = err.code === "illegal_transition" ? "illegal_transition" : "conflict";
    const title = code === "illegal_transition" ? "Illegal transition" : "Conflict";
    return sendProblem(res, { status: 409, title, detail: err.message, code });
  }
  if (status === 422) {
    const code = err.code === "idempotency_key_reused" ? "idempotency_key_reused" : "unprocessable_entity";
    const title =
      code === "idempotency_key_reused" ? "Idempotency key reused" : "Unprocessable entity";
    return sendProblem(res, { status: 422, title, detail: err.message, code });
  }
  if (status === 501) {
    return sendProblem(res, {
      status: 501,
      title: "Not implemented",
      detail: err.message,
      code: "not_implemented",
    });
  }
  console.error(
    "shared_admin_error",
    redactPiiForLog({
      name: err.name,
      code: err.code,
      path: req?.path,
      body: req?.body,
    })
  );
  return sendProblem(res, {
    status: 500,
    title: "Internal server error",
    code: "internal_error",
  });
}

module.exports = {
  sendProblem,
  fromServiceError,
};