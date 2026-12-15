const PAYMENT_METHODS = ["cash", "card_present", "bank_transfer", "other"];

const PAYMENT_STATUSES = [
  "notPaid",
  "awaiting",
  "partiallyPaid",
  "paid",
  "partiallyRefunded",
  "refunded",
  "cancelled",
];

const PAYMENT_TRANSITIONS = {
  notPaid: ["awaiting", "partiallyPaid", "paid", "cancelled"],
  awaiting: ["partiallyPaid", "paid", "notPaid", "cancelled"],
  partiallyPaid: ["notPaid", "paid", "partiallyRefunded", "refunded"],
  paid: ["notPaid", "partiallyPaid", "partiallyRefunded", "refunded"],
  partiallyRefunded: ["refunded"],
  refunded: [],
  cancelled: [],
};

const REFUNDABLE_PAYMENT_STATUSES = new Set([
  "partiallyPaid",
  "paid",
  "partiallyRefunded",
]);

function serviceError(message, { status = 400, code = "bad_request", ...extra } = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  Object.assign(err, extra);
  return err;
}

function sumActivePaymentAmounts(payments = []) {
  return payments.reduce((sum, payment) => {
    if (payment.voidedAt) return sum;
    return sum + (payment.amount || 0);
  }, 0);
}

function orderHasPaymentsLedger(orderDoc) {
  return orderDoc.paymentsLedgerVersion != null && orderDoc.paymentsLedgerVersion >= 1;
}

/** Paid baseline from persisted stamp only (set by ledger migration or explicit data). */
function resolveLegacyPaidBaselineCents(orderDoc) {
  if (orderDoc.legacyPaidBaselineCents != null) {
    return Math.max(0, orderDoc.legacyPaidBaselineCents);
  }
  return 0;
}

/**
 * Response-only baseline for unstamped pre-ledger completed orders (GET must not write).
 */
function resolveLegacyPaidBaselineForRead(orderDoc) {
  const stamped = resolveLegacyPaidBaselineCents(orderDoc);
  if (stamped > 0 || orderDoc.legacyPaidBaselineCents != null) return stamped;
  if (!orderHasPaymentsLedger(orderDoc) && orderDoc.status === "completed") {
    return Math.max(0, orderDoc.totalCents || 0);
  }
  return 0;
}

function computePaidTotalCents(orderDoc, payments = [], { forRead = false } = {}) {
  const baseline = forRead
    ? resolveLegacyPaidBaselineForRead(orderDoc)
    : resolveLegacyPaidBaselineCents(orderDoc);
  const fromLedger = sumActivePaymentAmounts(payments);
  return Math.min(orderDoc.totalCents, baseline + fromLedger);
}

function deriveMoneyPaymentStatus({ refundedTotal, paidAfter, total }) {
  if (refundedTotal > 0 && refundedTotal >= paidAfter) return "refunded";
  if (refundedTotal > 0 && refundedTotal < paidAfter) return "partiallyRefunded";
  if (paidAfter <= 0) return "notPaid";
  if (paidAfter < total) return "partiallyPaid";
  return "paid";
}

function canTransitionPaymentStatus(fromStatus, toStatus) {
  if (fromStatus === toStatus) return true;
  const allowed = PAYMENT_TRANSITIONS[fromStatus];
  return Array.isArray(allowed) && allowed.includes(toStatus);
}

function recomputeOrderPaymentFields(orderDoc, payments = [], options = {}) {
  const refundedTotal = Math.max(0, orderDoc.refundedTotalCents || 0);
  const paidTotal = computePaidTotalCents(orderDoc, payments, options);
  const total = orderDoc.totalCents;
  const current = orderDoc.paymentStatus || "notPaid";
  let nextStatus;

  if (current === "cancelled" || orderDoc.status === "cancelled") {
    nextStatus = "cancelled";
  } else {
    nextStatus = deriveMoneyPaymentStatus({ refundedTotal, paidAfter: paidTotal, total });
    if (!canTransitionPaymentStatus(current, nextStatus)) {
      throw serviceError("Illegal payment status transition", {
        status: 409,
        code: "illegal_transition",
      });
    }
  }

  const refundableAmount = REFUNDABLE_PAYMENT_STATUSES.has(nextStatus)
    ? Math.max(0, paidTotal - refundedTotal)
    : 0;

  return {
    paymentStatus: nextStatus,
    paidTotalCents: paidTotal,
    refundedTotalCents: refundedTotal,
    refundableAmountCents: refundableAmount,
    balanceDueCents: Math.max(0, total - paidTotal),
  };
}

module.exports = {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PAYMENT_TRANSITIONS,
  REFUNDABLE_PAYMENT_STATUSES,
  serviceError,
  sumActivePaymentAmounts,
  orderHasPaymentsLedger,
  resolveLegacyPaidBaselineCents,
  resolveLegacyPaidBaselineForRead,
  computePaidTotalCents,
  recomputeOrderPaymentFields,
  canTransitionPaymentStatus,
};