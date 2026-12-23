const { isAccountTeamsEnabled } = require("../../shared/config/accountTeams");
const accountingService = require("./accounting/accounting.service");
const { fromServiceError, sendProblem } = require("./problem");

function teamsUnavailable(res) {
  return sendProblem(res, {
    status: 404,
    title: "Not found",
    detail: "Account teams are not enabled",
    code: "not_found",
  });
}

function readIdempotencyKey(req, required = false) {
  const raw = req.get("Idempotency-Key") || req.get("idempotency-key");
  const key = raw == null ? "" : String(raw).trim();
  if (required && !key) {
    const err = new Error("Idempotency-Key is required");
    err.status = 400;
    err.code = "idempotency_key_required";
    throw err;
  }
  return key;
}

function withNoStore(res) {
  res.set("Cache-Control", "no-store");
}

exports.getAccountingSettings = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await accountingService.getSettings(req.params.orgId, req.user);
    res.json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.updateAccountingSettings = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await accountingService.updateSettings(req.params.orgId, req.user, req.body || {});
    res.json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getPeriodLock = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await accountingService.getPeriodLock(req.params.orgId, req.user));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.setPeriodLock = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    readIdempotencyKey(req);
    res.json(await accountingService.setPeriodLock(req.params.orgId, req.user, req.body || {}));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.listPeriodLockHistory = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await accountingService.listPeriodLockHistory(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.listDocuments = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    withNoStore(res);
    res.json(await accountingService.listDocuments(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.issueAccountingDocument = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const key = readIdempotencyKey(req, true);
    const { statusCode, body } = await accountingService.issueAccountingDocument(
      req.params.orgId,
      req.user,
      req.body || {},
      key
    );
    withNoStore(res);
    res.status(statusCode).json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.listLedger = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await accountingService.listLedger(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getAccountingSummary = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    res.json(await accountingService.getAccountingSummary(req.params.orgId, req.user, req.query));
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getAccountingDocument = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    withNoStore(res);
    res.json(
      await accountingService.getAccountingDocument(
        req.params.orgId,
        req.user,
        req.params.documentId
      )
    );
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Document not found", req });
  }
};

exports.printAccountingDocument = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const html = await accountingService.printAccountingDocument(
      req.params.orgId,
      req.user,
      req.params.documentId
    );
    withNoStore(res);
    res.set("Content-Type", "text/html; charset=utf-8");
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    res.send(html);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Document not found", req });
  }
};

exports.exportLedgerCsv = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const csv = await accountingService.exportLedgerCsv(req.params.orgId, req.user, req.query);
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Cache-Control", "no-store");
    res.send(csv);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.getAccountingPeriodSummary = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const body = await accountingService.getAccountingPeriodSummary(
      req.params.orgId,
      req.user,
      req.query
    );
    res.set("Cache-Control", "no-store");
    res.json(body);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};

exports.exportAccountingLedgerCsvV2 = async (req, res) => {
  try {
    if (!isAccountTeamsEnabled()) return teamsUnavailable(res);
    const result = await accountingService.exportAccountingLedgerCsvV2(
      req.params.orgId,
      req.user,
      req.query
    );
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Cache-Control", "no-store");
    res.set("Content-Disposition", `attachment; filename="${result.filename}"`);
    res.set("X-Export-Truncated", result.truncated ? "true" : "false");
    res.set("X-Export-Row-Count", String(result.rowCount));
    res.send(result.csv);
  } catch (err) {
    fromServiceError(res, err, { notFoundTitle: "Organization not found", req });
  }
};