const { isSharedAdminAccountingModuleEnabled } = require("../../../shared/config/sharedAdminAccounting");
const SharedAdminAccountingSettings = require("../models/SharedAdminAccountingSettings");
const { accountingError } = require("./accounting.errors");
const { calendarDateInTimezone, periodKeyForDate } = require("./accounting.timezone");

async function loadAccountingSettings(orgId) {
  return SharedAdminAccountingSettings.findOne({ org: orgId }).lean();
}

function isDateOnOrBeforeClosedThrough(utcInstant, closedThrough, timezone) {
  if (!closedThrough) return false;
  const day = calendarDateInTimezone(utcInstant, timezone);
  return day <= closedThrough;
}

async function assertAccountingModulePeriodAllowsPosting(orgId, utcInstant, { field = "issuedAt" } = {}) {
  if (!isSharedAdminAccountingModuleEnabled()) return;
  const settings = await loadAccountingSettings(orgId);
  if (!settings?.closedThrough) return;
  const tz = settings.timezone || "UTC";
  if (isDateOnOrBeforeClosedThrough(utcInstant, settings.closedThrough, tz)) {
    throw accountingError("Accounting period is closed for this posting date", {
      status: 409,
      code: "period_closed",
      closedThrough: settings.closedThrough,
      field,
    });
  }
}

async function assertPaymentLedgerNotInClosedPeriod(orgId, payment) {
  if (!isSharedAdminAccountingModuleEnabled()) return;
  const settings = await loadAccountingSettings(orgId);
  if (!settings?.closedThrough) return;
  const tz = settings.timezone || "UTC";
  if (isDateOnOrBeforeClosedThrough(payment.createdAt, settings.closedThrough, tz)) {
    throw accountingError("Payment entry falls in a closed period", {
      status: 409,
      code: "period_closed",
      closedThrough: settings.closedThrough,
    });
  }
}

async function assertOrderChargeNotInClosedPeriod(orgId, orderDoc) {
  if (!isSharedAdminAccountingModuleEnabled()) return;
  if (!orderDoc || orderDoc.status === "draft") return;
  const settings = await loadAccountingSettings(orgId);
  if (!settings?.closedThrough) return;
  const tz = settings.timezone || "UTC";
  const chargeAt = orderDoc.openedAt || orderDoc.createdAt;
  if (isDateOnOrBeforeClosedThrough(chargeAt, settings.closedThrough, tz)) {
    throw accountingError("Order charge falls in a closed period", {
      status: 409,
      code: "period_closed",
      closedThrough: settings.closedThrough,
    });
  }
}

function todayInOrgTimezone(timezone) {
  return calendarDateInTimezone(new Date(), timezone);
}

function assertCloseDateEnded(closedThrough, timezone) {
  const today = todayInOrgTimezone(timezone);
  if (closedThrough >= today) {
    throw accountingError("Period close date must be before today in org timezone", {
      status: 409,
      code: "period_not_ended",
    });
  }
}

module.exports = {
  loadAccountingSettings,
  isDateOnOrBeforeClosedThrough,
  assertAccountingModulePeriodAllowsPosting,
  assertPaymentLedgerNotInClosedPeriod,
  assertOrderChargeNotInClosedPeriod,
  todayInOrgTimezone,
  assertCloseDateEnded,
  calendarDateInTimezone,
  periodKeyForDate,
};