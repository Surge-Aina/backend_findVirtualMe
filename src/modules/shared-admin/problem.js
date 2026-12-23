const PROBLEM_BASE = "https://findvirtual.me/problems";
const { redactPiiForLog } = require("./sharedAdminPii");

function sendProblem(res, { status, title, detail, code = "error", ...extensions }) {
  res
    .status(status)
    .type("application/problem+json")
    .json({
      type: `${PROBLEM_BASE}/${code}`,
      title,
      status,
      ...(detail ? { detail } : {}),
      code,
      ...extensions,
    });
}

function fromServiceError(res, err, { notFoundTitle = "Not found", req } = {}) {
  const status = err.status || 500;
  if (status === 403) {
    return sendProblem(res, { status: 403, title: "Forbidden", detail: err.message, code: "forbidden" });
  }
  if (status === 404) {
    const code =
      err.code === "invalid_invite"
        ? "invalid_invite"
        : err.code === "customer_not_found"
          ? "customer_not_found"
          : "not_found";
    const title =
      code === "invalid_invite"
        ? "Invalid invite"
        : code === "customer_not_found"
          ? "Customer not found"
          : notFoundTitle;
    return sendProblem(res, { status: 404, title, detail: err.message, code });
  }
  if (status === 400) {
    const code =
      err.code === "idempotency_key_required"
        ? "idempotency_key_required"
        : err.code === "invalid_query"
          ? "invalid_query"
          : "bad_request";
    const title =
      code === "idempotency_key_required"
        ? "Idempotency key required"
        : code === "invalid_query"
          ? "Invalid query"
          : "Bad request";
    return sendProblem(res, { status: 400, title, detail: err.message, code });
  }
  if (status === 409) {
    const known = new Set([
      "illegal_transition",
      "order_cancelled",
      "payment_exceeds_balance",
      "void_exceeds_refundable",
      "balance_not_refunded",
      "idempotency_in_progress",
      "duplicate_customer",
      "customer_has_orders",
      "customer_archived",
      "timezone_locked",
      "period_closed",
      "period_not_ended",
      "period_not_closed",
      "credit_note_not_available",
      "invoice_required",
      "receipt_not_available",
      "order_not_billable",
      "document_exists",
      "refunds_not_supported",
      "order_not_cancelled",
      "last_admin",
      "already_member",
      "already_invited",
      "invite_not_pending",
      "too_many_invites",
      "endpoint_disabled",
      "too_many_webhook_endpoints",
    ]);
    const code = known.has(err.code) ? err.code : "conflict";
    const title =
      code === "illegal_transition"
        ? "Illegal transition"
        : code === "order_cancelled"
          ? "Order cancelled"
          : code === "payment_exceeds_balance"
            ? "Payment exceeds balance"
            : code === "void_exceeds_refundable"
              ? "Void exceeds refundable"
              : code === "balance_not_refunded"
                ? "Balance not refunded"
                : "Conflict";
    const extensions = {};
    if (err.balanceDue != null) extensions.balanceDue = err.balanceDue;
    if (err.refundableAmount != null) extensions.refundableAmount = err.refundableAmount;
    if (err.existingCustomerId) extensions.existingCustomerId = err.existingCustomerId;
    if (err.matchedField) extensions.matchedField = err.matchedField;
    return sendProblem(res, {
      status: 409,
      title,
      detail: err.message,
      code,
      ...extensions,
    });
  }
  if (status === 412) {
    const code = err.code === "version_conflict" ? "version_conflict" : "precondition_failed";
    return sendProblem(res, {
      status: 412,
      title: "Precondition failed",
      detail: err.message,
      code,
    });
  }
  if (status === 429) {
    return sendProblem(res, {
      status: 429,
      title: "Too many requests",
      detail: err.message,
      code: err.code === "too_many_requests" ? "too_many_requests" : "too_many_requests",
    });
  }
  if (status === 422) {
    const known422 = new Set(["idempotency_key_reused", "role_not_assignable", "validation_failed"]);
    const code = known422.has(err.code) ? err.code : "unprocessable_entity";
    const title =
      code === "idempotency_key_reused"
        ? "Idempotency key reused"
        : code === "role_not_assignable"
          ? "Role not assignable"
          : "Unprocessable entity";
    return sendProblem(res, { status: 422, title, detail: err.message, code });
  }
  if (status === 503) {
    const code =
      err.code === "credential_storage_unconfigured"
        ? "credential_storage_unconfigured"
        : "service_unavailable";
    return sendProblem(res, {
      status: 503,
      title: "Service unavailable",
      detail: err.message,
      code,
    });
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