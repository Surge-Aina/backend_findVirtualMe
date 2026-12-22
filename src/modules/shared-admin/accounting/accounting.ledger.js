const SharedAdminOrder = require("../models/SharedAdminOrder");
const SharedAdminPayment = require("../models/SharedAdminPayment");
const SharedAdminAccountingLedgerSnapshot = require("../models/SharedAdminAccountingLedgerSnapshot");
const { accountingError } = require("./accounting.errors");
const { calendarDateInTimezone } = require("./accounting.timezone");

function chargeOccurredAt(order) {
  if (order.status === "draft") return null;
  return order.openedAt || null;
}

function buildChargeEntry(order) {
  const occurredAt = chargeOccurredAt(order);
  if (!occurredAt) return null;
  const unpaid = Math.max(0, order.totalCents - (order.ledgerPaymentTotalCents || 0));
  return {
    id: `led_charge_${order._id}`,
    type: "charge",
    occurredAt,
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    paymentId: null,
    refundId: null,
    currency: order.currency || "USD",
    amount: order.totalCents,
    debitAccount: "receivable",
    creditAccount: "revenue",
    taxTotal: order.taxCents ?? 0,
    _unpaidAtCancel: unpaid,
  };
}

function buildCancellationEntry(order) {
  if (order.status !== "cancelled") return null;
  const chargeAt = chargeOccurredAt(order);
  if (!chargeAt || !order.cancelledAt) return null;
  const paid = order.ledgerPaymentTotalCents || 0;
  const amount = Math.max(0, order.totalCents - paid);
  if (amount <= 0) return null;
  return {
    id: `led_cancel_${order._id}`,
    type: "cancellation",
    occurredAt: order.cancelledAt,
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    paymentId: null,
    refundId: null,
    currency: order.currency || "USD",
    amount,
    debitAccount: "revenue",
    creditAccount: "receivable",
    taxTotal: null,
  };
}

function buildPaymentEntries(payments) {
  const rows = [];
  for (const payment of payments) {
    rows.push({
      id: `led_payment_${payment._id}`,
      type: "payment",
      occurredAt: payment.createdAt,
      orderId: String(payment.orderId),
      orderNumber: payment.orderNumber,
      paymentId: String(payment._id),
      refundId: null,
      currency: payment.currency || "USD",
      amount: payment.amount,
      debitAccount: "cash",
      creditAccount: "receivable",
      taxTotal: null,
    });
    if (payment.voidedAt) {
      rows.push({
        id: `led_void_${payment._id}`,
        type: "payment_void",
        occurredAt: payment.voidedAt,
        orderId: String(payment.orderId),
        orderNumber: payment.orderNumber,
        paymentId: String(payment._id),
        refundId: null,
        currency: payment.currency || "USD",
        amount: payment.amount,
        debitAccount: "receivable",
        creditAccount: "cash",
        taxTotal: null,
      });
    }
  }
  return rows;
}

async function loadLedgerEntries(orgId) {
  const orders = await SharedAdminOrder.find({
    org: orgId,
    status: { $ne: "draft" },
  })
    .select(
      "orderNumber status totalCents taxCents currency openedAt createdAt cancelledAt updatedAt ledgerPaymentTotalCents legacyPaidBaselineCents"
    )
    .lean();
  const orderById = new Map(orders.map((o) => [String(o._id), o]));
  const payments = await SharedAdminPayment.find({ org: orgId }).lean();
  const enrichedPayments = payments.map((p) => ({
    ...p,
    orderNumber: orderById.get(String(p.orderId))?.orderNumber || "",
    currency: orderById.get(String(p.orderId))?.currency || "USD",
  }));
  const entries = [];
  for (const order of orders) {
    const charge = buildChargeEntry(order);
    if (charge) entries.push(charge);
    const cancel = buildCancellationEntry(order);
    if (cancel) entries.push(cancel);
    if (
      order.legacyPaidBaselineCents > 0 &&
      !payments.some((p) => String(p.orderId) === String(order._id))
    ) {
      const occurredAt = chargeOccurredAt(order);
      entries.push({
        id: `led_baseline_${order._id}`,
        type: "payment",
        occurredAt,
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentId: null,
        refundId: null,
        currency: order.currency || "USD",
        amount: order.legacyPaidBaselineCents,
        debitAccount: "cash",
        creditAccount: "receivable",
        taxTotal: null,
      });
    }
  }
  entries.push(...buildPaymentEntries(enrichedPayments));
  entries.sort((a, b) => {
    const diff = new Date(a.occurredAt) - new Date(b.occurredAt);
    if (diff !== 0) return diff;
    return String(a.id).localeCompare(String(b.id));
  });
  return entries.map(({ _unpaidAtCancel, ...entry }) => entry);
}

function daysBetweenInclusive(from, to) {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  const diff = Math.round((end - start) / (24 * 60 * 60 * 1000));
  return diff + 1;
}

function assertCsvDateRange(from, to) {
  if (!from || !to) return;
  if (from > to) {
    throw accountingError("from must be on or before to", {
      status: 422,
      code: "validation_failed",
    });
  }
  if (daysBetweenInclusive(from, to) > 366) {
    throw accountingError("Date range too large", { status: 422, code: "range_too_large" });
  }
}

async function loadMergedLedgerEntries(orgId, settings) {
  const timezone = settings?.timezone || "UTC";
  const closedThrough = settings?.closedThrough || null;
  const live = await loadLedgerEntries(orgId);
  if (!closedThrough) return live;
  const snap = await SharedAdminAccountingLedgerSnapshot.findOne({ org: orgId, closedThrough }).lean();
  if (!snap?.entries?.length) return live;
  const frozen = snap.entries;
  const open = live.filter(
    (entry) => calendarDateInTimezone(entry.occurredAt, timezone) > closedThrough
  );
  const merged = [...frozen, ...open];
  merged.sort((a, b) => {
    const diff = new Date(a.occurredAt) - new Date(b.occurredAt);
    if (diff !== 0) return diff;
    return String(a.id).localeCompare(String(b.id));
  });
  return merged;
}

function filterEntriesByType(entries, type) {
  if (!type) return entries;
  return entries.filter((entry) => entry.type === type);
}

function normalizeLedgerCurrency(raw) {
  if (raw == null || String(raw).trim() === "") return null;
  const code = String(raw).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    throw accountingError("currency must be a 3-letter ISO 4217 code", {
      status: 422,
      code: "validation_failed",
    });
  }
  return code;
}

function filterEntriesByCurrency(entries, currency) {
  if (!currency) return entries;
  return entries.filter((entry) => entry.currency === currency);
}

function filterEntriesByOrgDates(entries, timezone, from, to) {
  let rows = entries;
  if (from) {
    rows = rows.filter((e) => calendarDateInTimezone(e.occurredAt, timezone) >= from);
  }
  if (to) {
    rows = rows.filter((e) => calendarDateInTimezone(e.occurredAt, timezone) <= to);
  }
  return rows;
}

function encodeLedgerCursor(id) {
  return Buffer.from(String(id), "utf8").toString("base64url");
}

function decodeLedgerCursor(cursor) {
  if (!cursor) return null;
  try {
    return Buffer.from(String(cursor), "base64url").toString("utf8");
  } catch (_err) {
    return null;
  }
}

function paginateLedger(entries, { cursor, limit, sortDesc = true }) {
  let rows = [...entries];
  if (sortDesc) {
    rows.reverse();
  }
  let start = 0;
  if (cursor) {
    const idx = rows.findIndex((e) => e.id === cursor);
    start = idx >= 0 ? idx + 1 : 0;
  }
  const slice = rows.slice(start, start + limit + 1);
  const hasMore = slice.length > limit;
  const items = hasMore ? slice.slice(0, limit) : slice;
  return {
    items,
    nextCursor: hasMore ? items[items.length - 1].id : null,
  };
}

function csvEscapeCell(value) {
  const str = value == null ? "" : String(value);
  const needsQuote = /[",\r\n]/.test(str) || /^[=+\-@\t]/.test(str);
  let out = str;
  if (/^[=+\-@\t\r]/.test(out)) {
    out = `'${out}`;
  }
  if (needsQuote) {
    out = `"${out.replace(/"/g, '""')}"`;
  }
  return out;
}

function entriesToCsv(entries) {
  const header =
    "id,occurredAt,type,orderId,orderNumber,paymentId,refundId,currency,amount,debitAccount,creditAccount,taxTotal";
  const lines = entries.map((e) =>
    [
      e.id,
      new Date(e.occurredAt).toISOString(),
      e.type,
      e.orderId,
      e.orderNumber,
      e.paymentId ?? "",
      e.refundId ?? "",
      e.currency,
      e.amount,
      e.debitAccount,
      e.creditAccount,
      e.taxTotal ?? "",
    ]
      .map(csvEscapeCell)
      .join(",")
  );
  return `${header}\r\n${lines.join("\r\n")}\r\n`;
}

function buildSummaryRows(entries, timezone, { from, to, granularity = "month" }) {
  const buckets = new Map();
  for (const entry of entries) {
    const day = calendarDateInTimezone(entry.occurredAt, timezone);
    if (from && day < from) continue;
    if (to && day > to) continue;
    const label = granularity === "year" ? day.slice(0, 4) : granularity === "day" ? day : day.slice(0, 7);
    const key = `${label}:${entry.currency}`;
    if (!buckets.has(key)) {
      buckets.set(key, {
        period: { start: day, end: day, label },
        currency: entry.currency,
        gross: 0,
        refunds: 0,
        received: 0,
        entryCount: 0,
        closed: false,
      });
    }
    const row = buckets.get(key);
    row.entryCount += 1;
    if (entry.type === "charge") row.gross += entry.amount;
    if (entry.type === "cancellation") row.gross -= entry.amount;
    if (entry.type === "payment") row.received += entry.amount;
    if (entry.type === "payment_void") row.received -= entry.amount;
    row.net = row.gross - row.refunds;
    row.outstanding = 0;
  }
  return [...buckets.values()].sort((a, b) => a.period.label.localeCompare(b.period.label));
}

module.exports = {
  loadLedgerEntries,
  loadMergedLedgerEntries,
  filterEntriesByOrgDates,
  filterEntriesByType,
  normalizeLedgerCurrency,
  filterEntriesByCurrency,
  paginateLedger,
  entriesToCsv,
  encodeLedgerCursor,
  decodeLedgerCursor,
  chargeOccurredAt,
  buildChargeEntry,
  buildCancellationEntry,
  assertCsvDateRange,
  buildSummaryRows,
  daysBetweenInclusive,
};