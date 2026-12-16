const { accountingError } = require("./accounting.errors");

function isValidIanaTimezone(timezone) {
  if (!timezone || typeof timezone !== "string") return false;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: timezone.trim() }).format(new Date());
    return true;
  } catch (_err) {
    return false;
  }
}

function assertValidTimezone(timezone) {
  const tz = String(timezone || "").trim();
  if (!isValidIanaTimezone(tz)) {
    throw accountingError("timezone must be a valid IANA time zone", {
      status: 422,
      code: "unprocessable_entity",
    });
  }
  return tz;
}

function calendarDateInTimezone(date, timezone) {
  const d = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function periodKeyForDate(date, timezone) {
  const day = calendarDateInTimezone(date, timezone);
  return day.slice(0, 7);
}

module.exports = {
  isValidIanaTimezone,
  assertValidTimezone,
  calendarDateInTimezone,
  periodKeyForDate,
};