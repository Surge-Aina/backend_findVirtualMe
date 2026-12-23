const mongoose = require("mongoose");
const usersRolesService = require("../usersRoles.service");
const { PERMISSION, permissionsForRole } = require("../permissionsCatalog");
const SharedAdminOrder = require("../models/SharedAdminOrder");
const SharedAdminPayment = require("../models/SharedAdminPayment");
const SharedAdminAccountingSettings = require("../models/SharedAdminAccountingSettings");
const { SharedAdminAccountingSequence } = require("../models/SharedAdminAccountingSequence");
const { SharedAdminAccountingDocument } = require("../models/SharedAdminAccountingDocument");
const SharedAdminAccountingLedgerSnapshot = require("../models/SharedAdminAccountingLedgerSnapshot");
const SharedAdminAccountingPeriodLog = require("../models/SharedAdminAccountingPeriodLog");
const { accountingError } = require("./accounting.errors");
const { assertValidTimezone } = require("./accounting.timezone");
const {
  assertAccountingModulePeriodAllowsPosting,
  assertCloseDateEnded,
  loadAccountingSettings,
  todayInOrgTimezone,
} = require("./accounting.periodLock");
const {
  loadLedgerEntries,
  loadMergedLedgerEntries,
  filterEntriesByOrgDates,
  filterEntriesByType,
  normalizeLedgerCurrency,
  filterEntriesByCurrency,
  paginateLedger,
  entriesToCsv,
  assertCsvDateRange,
  buildSummaryRows,
} = require("./accounting.ledger");
const {
  parsePeriodSummaryQuery,
  parseExportCsvV2Query,
  previousPeriodRange,
} = require("./accountingV2Query");
const {
  aggregatePeriodTotals,
  buildPreviousPeriodComparison,
  taxTrackedForTotals,
} = require("./accounting.periodSummary");
const { calendarDateInTimezone } = require("./accounting.timezone");
const {
  formatAccountingDocument,
  renderPrintableHtml,
} = require("./accounting.documentResponse");
const { redactPiiForLog } = require("../sharedAdminPii");
const { emitPeriodLockIntegrationEvent } = require("../integrations/accountingIntegrations");

const DOCUMENT_REQUEST_FIELDS = {
  invoice: new Set(["kind", "orderId"]),
  receipt: new Set(["kind", "orderId", "paymentId"]),
  credit_note: new Set(["kind", "orderId", "refundId"]),
};

function validateDocumentRequest(body, kind) {
  const allowed = DOCUMENT_REQUEST_FIELDS[kind];
  if (!allowed) {
    throw accountingError("kind is required", { status: 422, code: "validation_failed" });
  }
  for (const key of Object.keys(body || {})) {
    if (!allowed.has(key)) {
      throw accountingError(`Unknown field: ${key}`, {
        status: 422,
        code: "validation_failed",
      });
    }
  }
  if (kind === "credit_note" && body.refundId) {
    throw accountingError("Refund credit notes are not supported", {
      status: 409,
      code: "refunds_not_supported",
    });
  }
}

const DOC_PREFIX = { receipt: "RCT", invoice: "INV", credit_note: "CRN" };

async function assertOrgPermissions(orgId, actor, permissions) {
  const org = await usersRolesService.getOrg(orgId, actor);
  const allowed = permissionsForRole(org.callerRole);
  for (const permission of permissions) {
    if (!allowed.includes(permission)) {
      const err = new Error("Forbidden");
      err.status = 403;
      throw err;
    }
  }
  return org;
}

async function getOrCreateSettingsDoc(orgId) {
  let doc = await SharedAdminAccountingSettings.findOne({ org: orgId });
  if (!doc) {
    doc = await SharedAdminAccountingSettings.create({ org: orgId, timezone: "UTC" });
  }
  return doc;
}

async function reserveDocumentNumber(orgId, kind, session) {
  let row = await SharedAdminAccountingSequence.findOne({ org: orgId, kind }).session(session);
  if (!row) {
    [row] = await SharedAdminAccountingSequence.create(
      [{ org: orgId, kind, nextNumber: 2 }],
      { session }
    );
    const seq = 1;
    const prefix = DOC_PREFIX[kind] || "DOC";
    return { sequence: seq, number: `${prefix}-${String(seq).padStart(6, "0")}` };
  }
  const seq = row.nextNumber;
  row.nextNumber += 1;
  await row.save({ session });
  const prefix = DOC_PREFIX[kind] || "DOC";
  return { sequence: seq, number: `${prefix}-${String(seq).padStart(6, "0")}` };
}

function customerSnapshotFromOrder(order) {
  const name = [order.customerFirstName, order.customerLastName].filter(Boolean).join(" ").trim();
  return {
    customerName: name,
    customerEmail: order.customerEmail || "",
    customerPhone: order.customerPhone || "",
    customerAddress: order.shippingAddress || {},
  };
}

async function hydrateAccountingDocument(orgId, doc) {
  const order = await SharedAdminOrder.findOne({ _id: doc.orderId, org: orgId }).lean();
  const payment = doc.paymentId
    ? await SharedAdminPayment.findOne({ _id: doc.paymentId, org: orgId }).lean()
    : null;
  const invoice = doc.invoiceId
    ? await SharedAdminAccountingDocument.findOne({ _id: doc.invoiceId, org: orgId }).lean()
    : doc.kind === "invoice"
      ? doc
      : await SharedAdminAccountingDocument.findOne({
          org: orgId,
          orderId: doc.orderId,
          kind: "invoice",
        }).lean();
  return formatAccountingDocument(doc, {
    orgId: String(orgId),
    order,
    payment,
    invoice,
    voided: Boolean(payment?.voidedAt),
    paymentVoidedAt: payment?.voidedAt || null,
  });
}

async function sumCreditNotesForInvoice(orgId, orderId, session) {
  const q = SharedAdminAccountingDocument.find({
    org: orgId,
    orderId,
    kind: "credit_note",
  });
  if (session) q.session(session);
  const rows = await q.lean();
  return rows.reduce((sum, row) => sum + (row.amountCents || 0), 0);
}

async function hasCancellationCreditNote(orgId, orderId, session) {
  const q = SharedAdminAccountingDocument.findOne({
    org: orgId,
    orderId,
    kind: "credit_note",
    creditReason: "cancellation",
  });
  if (session) q.session(session);
  return Boolean(await q.lean());
}

async function findInvoice(orgId, orderId, session) {
  const q = SharedAdminAccountingDocument.findOne({ org: orgId, orderId, kind: "invoice" });
  if (session) q.session(session);
  return q;
}

async function getSettings(orgId, actor) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ]);
  const settings = await getOrCreateSettingsDoc(orgId);
  return { timezone: settings.timezone };
}

async function updateSettings(orgId, actor, body) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_CLOSE]);
  const settings = await getOrCreateSettingsDoc(orgId);
  if (settings.timezoneLocked) {
    throw accountingError("Timezone cannot change after a period close", {
      status: 409,
      code: "timezone_locked",
    });
  }
  const timezone = assertValidTimezone(body.timezone);
  settings.timezone = timezone;
  await settings.save();
  return { timezone: settings.timezone };
}

async function formatPeriodLock(orgId, settings) {
  const closedThrough = settings?.closedThrough ?? null;
  if (!closedThrough) {
    return { closedThrough: null, closedAt: null, closedBy: null };
  }
  const latestClose = await SharedAdminAccountingPeriodLog.findOne({
    org: orgId,
    action: "close",
    closedThrough,
  })
    .sort({ at: -1, _id: -1 })
    .lean();
  return {
    closedThrough,
    closedAt: latestClose?.at ?? null,
    closedBy: latestClose?.by ? String(latestClose.by) : null,
  };
}

async function getPeriodLock(orgId, actor) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ]);
  const settings = await loadAccountingSettings(orgId);
  return formatPeriodLock(orgId, settings);
}

async function setPeriodLock(orgId, actor, body) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_CLOSE]);
  const settings = await getOrCreateSettingsDoc(orgId);
  const timezone = settings.timezone || "UTC";
  const next = body.closedThrough == null ? null : String(body.closedThrough).trim();
  const previous = settings.closedThrough;
  if (next === previous) {
    return formatPeriodLock(orgId, settings);
  }
  const isReopen = !next || (previous && next < previous);
  if (next && !isReopen) {
    assertCloseDateEnded(next, timezone);
  }
  if (isReopen && previous) {
    const reason = String(body.reason || "").trim();
    if (!reason) {
      throw accountingError("reason is required to reopen", {
        status: 422,
        code: "validation_failed",
      });
    }
  }
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      if (next && (!previous || next > previous)) {
        const entries = await loadLedgerEntries(orgId);
        const closedEntries = filterEntriesByOrgDates(entries, timezone, null, next);
        await SharedAdminAccountingLedgerSnapshot.findOneAndUpdate(
          { org: orgId, closedThrough: next },
          {
            $set: {
              takenAt: new Date(),
              takenBy: actor._id,
              entries: closedEntries,
            },
          },
          { upsert: true, session }
        );
        await SharedAdminAccountingPeriodLog.create(
          [
            {
              org: orgId,
              action: "close",
              at: new Date(),
              by: actor._id,
              previousClosedThrough: previous,
              closedThrough: next,
              reason: String(body.reason || "").trim(),
            },
          ],
          { session }
        );
        settings.closedThrough = next;
        settings.timezoneLocked = true;
        await settings.save({ session });
        return;
      }
      const reason = String(body.reason || "").trim();
      await SharedAdminAccountingPeriodLog.create(
        [
          {
            org: orgId,
            action: "reopen",
            at: new Date(),
            by: actor._id,
            previousClosedThrough: previous,
            closedThrough: next,
            reason,
          },
        ],
        { session }
      );
      settings.closedThrough = next;
      await settings.save({ session });
      if (next) {
        await SharedAdminAccountingLedgerSnapshot.deleteMany(
          { org: orgId, closedThrough: { $gt: next } },
          { session }
        );
      } else {
        await SharedAdminAccountingLedgerSnapshot.deleteMany({ org: orgId }, { session });
      }
    });
  } finally {
    await session.endSession();
  }
  const settingsAfter = await getOrCreateSettingsDoc(orgId);
  const closedThrough = settingsAfter.closedThrough;
  const eventType =
    closedThrough && (!previous || closedThrough > previous) ? "period.closed" : "period.reopened";
  setImmediate(() => {
    emitPeriodLockIntegrationEvent(orgId, eventType, {
      closedThrough,
      previousClosedThrough: previous,
      changedBy: actor._id,
    }).catch(() => {});
  });
  return formatPeriodLock(orgId, settingsAfter);
}

async function listPeriodLockHistory(orgId, actor, query = {}) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ]);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), 100);
  const filter = { org: orgId };
  if (query.cursor) {
    filter._id = { $lt: new mongoose.Types.ObjectId(query.cursor) };
  }
  const rows = await SharedAdminAccountingPeriodLog.find(filter)
    .sort({ at: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return {
    items: items.map((row) => ({
      id: String(row._id),
      action: row.action,
      at: row.at,
      by: String(row.by),
      previousClosedThrough: row.previousClosedThrough,
      closedThrough: row.closedThrough,
      reason: row.action === "reopen" ? row.reason : undefined,
    })),
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
  };
}

async function issueAccountingDocument(orgId, actor, body, idempotencyKey) {
  await assertOrgPermissions(orgId, actor, [
    PERMISSION.ACCOUNTING_ISSUE,
    PERMISSION.ORDERS_READ,
  ]);
  const kind = String(body.kind || "").trim();
  const orderId = body.orderId;
  if (!["invoice", "receipt", "credit_note"].includes(kind)) {
    throw accountingError("kind is required", { status: 422, code: "validation_failed" });
  }
  validateDocumentRequest(body, kind);
  const session = await mongoose.startSession();
  let doc;
  let statusCode = 201;
  try {
    await session.withTransaction(async () => {
      const settings = await getOrCreateSettingsDoc(orgId);
      const issuedAt = new Date();
      await assertAccountingModulePeriodAllowsPosting(orgId, issuedAt, { field: "issuedAt" });
      const order = await SharedAdminOrder.findOne({ _id: orderId, org: orgId }).session(session);
      if (!order) throw accountingError("Order not found", { status: 404, code: "not_found" });

      if (kind === "invoice") {
        if (order.status === "draft" || order.status === "cancelled") {
          throw accountingError("Order cannot be invoiced", {
            status: 409,
            code: "order_not_billable",
          });
        }
        const existing = await SharedAdminAccountingDocument.findOne({
          org: orgId,
          orderId,
          kind: "invoice",
        }).session(session);
        if (existing) {
          doc = existing;
          statusCode = 200;
          return;
        }
        const { sequence, number } = await reserveDocumentNumber(orgId, "invoice", session);
        const snapshot = customerSnapshotFromOrder(order);
        const occurredAt = order.openedAt || order.createdAt;
        const created = await SharedAdminAccountingDocument.create(
          [
            {
              org: orgId,
              kind: "invoice",
              sequence,
              number,
              orderId,
              occurredAt,
              issuedAt,
              issuedBy: actor._id,
              currency: order.currency || "USD",
              amountCents: order.totalCents,
              taxTotalCents: order.taxCents ?? 0,
              lineItems: order.lineItems || [],
              invoiceTotalCents: order.totalCents,
              idempotencyKey: idempotencyKey || null,
              ...snapshot,
            },
          ],
          { session }
        );
        doc = created[0];
        if (!order.billedAt) {
          order.billedAt = issuedAt;
          await order.save({ session });
        }
        return;
      }

      if (kind === "receipt") {
        const payment = await SharedAdminPayment.findOne({
          _id: body.paymentId,
          org: orgId,
          orderId,
        }).session(session);
        if (!payment) throw accountingError("Payment not found", { status: 404, code: "not_found" });
        const existing = await SharedAdminAccountingDocument.findOne({
          org: orgId,
          kind: "receipt",
          paymentId: payment._id,
        }).session(session);
        if (existing) {
          doc = existing;
          statusCode = 200;
          return;
        }
        if (payment.voidedAt) {
          throw accountingError("Receipt not available for voided payment", {
            status: 409,
            code: "receipt_not_available",
          });
        }
        const { sequence, number } = await reserveDocumentNumber(orgId, "receipt", session);
        const snapshot = customerSnapshotFromOrder(order);
        const created = await SharedAdminAccountingDocument.create(
          [
            {
              org: orgId,
              kind: "receipt",
              sequence,
              number,
              orderId,
              paymentId: payment._id,
              occurredAt: payment.createdAt,
              issuedAt,
              issuedBy: actor._id,
              currency: order.currency || "USD",
              amountCents: payment.amount,
              taxTotalCents: 0,
              lineItems: order.lineItems || [],
              invoiceTotalCents: order.totalCents,
              idempotencyKey: idempotencyKey || null,
              ...snapshot,
            },
          ],
          { session }
        );
        doc = created[0];
        return;
      }

      const invoice = await findInvoice(orgId, orderId, session);
      if (!invoice) {
        throw accountingError("Invoice required before credit note", {
          status: 409,
          code: "invoice_required",
        });
      }
      if (order.status !== "cancelled") {
        throw accountingError("Order must be cancelled before issuing a cancellation credit note", {
          status: 409,
          code: "order_not_cancelled",
        });
      }
      const existingCancel = await SharedAdminAccountingDocument.findOne({
        org: orgId,
        orderId,
        kind: "credit_note",
        creditReason: "cancellation",
      }).session(session);
      if (existingCancel) {
        doc = existingCancel;
        statusCode = 200;
        return;
      }

      const prior = await sumCreditNotesForInvoice(orgId, orderId, session);
      const creditReason = "cancellation";
      const amountCents = Math.max(0, order.totalCents - prior);
      if (amountCents <= 0) {
        throw accountingError("No remaining amount for cancellation credit note", {
          status: 409,
          code: "credit_note_not_available",
        });
      }
      if (prior + amountCents > order.totalCents) {
        throw accountingError("Credit notes would exceed invoice total", {
          status: 409,
          code: "credit_note_not_available",
        });
      }

      const { sequence, number } = await reserveDocumentNumber(orgId, "credit_note", session);
      const snapshot = customerSnapshotFromOrder(order);
      const created = await SharedAdminAccountingDocument.create(
        [
          {
            org: orgId,
            kind: "credit_note",
            creditReason,
            sequence,
            number,
            orderId,
            refundId: null,
            invoiceId: invoice._id,
            occurredAt: issuedAt,
            issuedAt,
            issuedBy: actor._id,
            currency: order.currency || "USD",
            amountCents,
            taxTotalCents: 0,
            lineItems: order.lineItems || [],
            invoiceTotalCents: order.totalCents,
            idempotencyKey: idempotencyKey || null,
            ...snapshot,
          },
        ],
        { session }
      );
      doc = created[0];
    });
  } catch (err) {
    if (err.code === 11000) {
      throw accountingError(
        `Duplicate document (${JSON.stringify(err.keyPattern || {})})`,
        { status: 409, code: "document_exists" }
      );
    }
    throw err;
  } finally {
    await session.endSession();
  }
  console.info(
    "shared_admin_accounting_document_issued",
    redactPiiForLog({ kind, orgId: String(orgId), orderId: String(orderId), statusCode })
  );
  return {
    statusCode,
    body: await hydrateAccountingDocument(orgId, doc.toObject ? doc.toObject() : doc),
  };
}

async function listDocuments(orgId, actor, query = {}) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ, PERMISSION.ORDERS_READ]);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 25, 1), 100);
  const filter = { org: orgId };
  if (query.orderId) filter.orderId = query.orderId;
  if (query.kind) filter.kind = query.kind;
  const docs = await SharedAdminAccountingDocument.find(filter)
    .sort({ issuedAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = docs.length > limit;
  const items = hasMore ? docs.slice(0, limit) : docs;
  const hydrated = await Promise.all(items.map((d) => hydrateAccountingDocument(orgId, d)));
  return {
    items: hydrated,
    nextCursor: hasMore ? String(items[items.length - 1]._id) : null,
  };
}

async function getAccountingDocument(orgId, actor, documentId) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ, PERMISSION.ORDERS_READ]);
  const doc = await SharedAdminAccountingDocument.findOne({ _id: documentId, org: orgId }).lean();
  if (!doc) throw accountingError("Document not found", { status: 404, code: "not_found" });
  return hydrateAccountingDocument(orgId, doc);
}

async function printAccountingDocument(orgId, actor, documentId) {
  const body = await getAccountingDocument(orgId, actor, documentId);
  return renderPrintableHtml(body);
}

async function listLedger(orgId, actor, query = {}) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ]);
  const settings = await getOrCreateSettingsDoc(orgId);
  const timezone = settings.timezone || "UTC";
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 200);
  let entries = await loadMergedLedgerEntries(orgId, settings);
  entries = filterEntriesByOrgDates(entries, timezone, query.from || null, query.to || null);
  entries = filterEntriesByType(entries, query.type || null);
  const currency = normalizeLedgerCurrency(query.currency);
  entries = filterEntriesByCurrency(entries, currency);
  if (query.orderId) {
    entries = entries.filter((e) => e.orderId === String(query.orderId));
  }
  const sortDesc = String(query.sort || "-occurredAt") !== "occurredAt";
  return paginateLedger(entries, { cursor: query.cursor, limit, sortDesc });
}

async function exportLedgerCsv(orgId, actor, query = {}) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_EXPORT]);
  const settings = await getOrCreateSettingsDoc(orgId);
  const timezone = settings.timezone || "UTC";
  const from = query.from || null;
  const to = query.to || null;
  assertCsvDateRange(from, to);
  let entries = await loadMergedLedgerEntries(orgId, settings);
  entries = filterEntriesByOrgDates(entries, timezone, from, to);
  entries = filterEntriesByType(entries, query.type || null);
  const currency = normalizeLedgerCurrency(query.currency);
  entries = filterEntriesByCurrency(entries, currency);
  if (entries.length > 50000) {
    throw accountingError("Range too large", { status: 422, code: "range_too_large" });
  }
  return entriesToCsv(entries);
}

async function getAccountingSummary(orgId, actor, query = {}) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ]);
  const settings = await getOrCreateSettingsDoc(orgId);
  const timezone = settings.timezone || "UTC";
  const entries = await loadMergedLedgerEntries(orgId, settings);
  const items = buildSummaryRows(entries, timezone, {
    from: query.from || null,
    to: query.to || null,
    granularity: query.granularity || "month",
  }).map((row) => ({
    ...row,
    closed: Boolean(settings.closedThrough && row.period.end <= settings.closedThrough),
  }));
  return { items };
}

const EXPORT_CSV_V2_MAX_ROWS = 10000;

async function getAccountingPeriodSummary(orgId, actor, query = {}) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_READ]);
  const parsed = parsePeriodSummaryQuery(query);
  const settings = await getOrCreateSettingsDoc(orgId);
  const timezone = settings.timezone || "UTC";
  const currency = normalizeLedgerCurrency(query.currency);
  const entries = await loadMergedLedgerEntries(orgId, settings);
  const currencies = aggregatePeriodTotals(
    entries,
    timezone,
    parsed.from,
    parsed.to,
    currency
  );
  const body = {
    from: parsed.from,
    to: parsed.to,
    timezone,
    currency,
    taxTracked: taxTrackedForTotals(currencies),
    feesTracked: false,
    payoutsTracked: false,
    currencies,
  };
  if (parsed.compare === "previous_period") {
    const prev = previousPeriodRange(parsed.from, parsed.to);
    const previousTotals = aggregatePeriodTotals(
      entries,
      timezone,
      prev.from,
      prev.to,
      currency
    );
    body.previousPeriod = {
      from: prev.from,
      to: prev.to,
      currencies: buildPreviousPeriodComparison(currencies, previousTotals),
    };
  }
  return body;
}

async function exportAccountingLedgerCsvV2(orgId, actor, query = {}) {
  await assertOrgPermissions(orgId, actor, [PERMISSION.ACCOUNTING_EXPORT]);
  const { from, to } = parseExportCsvV2Query(query);
  const settings = await getOrCreateSettingsDoc(orgId);
  const timezone = settings.timezone || "UTC";
  let entries = await loadMergedLedgerEntries(orgId, settings);
  entries = filterEntriesByOrgDates(entries, timezone, from, to);
  entries = filterEntriesByType(entries, query.type || null);
  const currency = normalizeLedgerCurrency(query.currency);
  entries = filterEntriesByCurrency(entries, currency);
  const truncated = entries.length > EXPORT_CSV_V2_MAX_ROWS;
  const exportRows = truncated ? entries.slice(0, EXPORT_CSV_V2_MAX_ROWS) : entries;
  const exportDay = calendarDateInTimezone(new Date(), timezone);
  return {
    csv: entriesToCsv(exportRows),
    truncated,
    rowCount: exportRows.length,
    filename: `ledger-${exportDay}.csv`,
  };
}

module.exports = {
  getSettings,
  updateSettings,
  getPeriodLock,
  setPeriodLock,
  listPeriodLockHistory,
  issueAccountingDocument,
  listDocuments,
  getAccountingDocument,
  printAccountingDocument,
  listLedger,
  exportLedgerCsv,
  getAccountingSummary,
  getAccountingPeriodSummary,
  exportAccountingLedgerCsvV2,
  sumCreditNotesForInvoice,
};