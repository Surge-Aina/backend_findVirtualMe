const { accountingError } = require("./accounting.errors");
const { daysBetweenInclusive } = require("./accounting.ledger");

const PII_QUERY_KEYS = new Set([
  "q",
  "email",
  "phone",
  "customer",
  "customerId",
  "name",
  "search",
]);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function invalidQuery(message = "Invalid query") {
  return accountingError(message, { status: 400, code: "invalid_query" });
}

function assertAllowedAccountingV2Query(query, allowedKeys) {
  for (const key of Object.keys(query || {})) {
    if (PII_QUERY_KEYS.has(key)) {
      throw invalidQuery("Personal-data query parameters are not allowed");
    }
    if (!allowedKeys.has(key)) {
      throw invalidQuery(`Unknown query parameter: ${key}`);
    }
  }
}

function parseAccountingV2Date(value, label) {
  const str = value == null ? "" : String(value).trim();
  if (!DATE_RE.test(str)) {
    throw invalidQuery(`${label} must be a calendar date (YYYY-MM-DD)`);
  }
  const [year, month, day] = str.split("-").map((part) => Number(part));
  const normalized = new Date(Date.UTC(year, month - 1, day));
  if (
    normalized.getUTCFullYear() !== year ||
    normalized.getUTCMonth() !== month - 1 ||
    normalized.getUTCDate() !== day
  ) {
    throw invalidQuery(`${label} must be a valid calendar date (YYYY-MM-DD)`);
  }
  return str;
}

function parseAccountingV2DateRange(query) {
  const from = parseAccountingV2Date(query.from, "from");
  const to = parseAccountingV2Date(query.to, "to");
  if (from > to) {
    throw invalidQuery("from must be on or before to");
  }
  if (daysBetweenInclusive(from, to) > 366) {
    throw invalidQuery("Date range must be at most 366 days");
  }
  return { from, to };
}

function parsePeriodSummaryQuery(query = {}) {
  assertAllowedAccountingV2Query(query, new Set(["from", "to", "currency", "compare"]));
  const range = parseAccountingV2DateRange(query);
  let compare = null;
  if (query.compare != null && String(query.compare).trim() !== "") {
    if (String(query.compare) !== "previous_period") {
      throw invalidQuery("compare must be previous_period when provided");
    }
    compare = "previous_period";
  }
  return { ...range, compare };
}

function parseExportCsvV2Query(query = {}) {
  assertAllowedAccountingV2Query(query, new Set(["from", "to", "currency", "type"]));
  return parseAccountingV2DateRange(query);
}

function previousPeriodRange(from, to) {
  const span = daysBetweenInclusive(from, to);
  const prevTo = addCalendarDays(from, -1);
  const prevFrom = addCalendarDays(prevTo, -(span - 1));
  return { from: prevFrom, to: prevTo };
}

function addCalendarDays(dateStr, deltaDays) {
  const d = new Date(`${dateStr}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

module.exports = {
  PII_QUERY_KEYS,
  parsePeriodSummaryQuery,
  parseExportCsvV2Query,
  previousPeriodRange,
  addCalendarDays,
};