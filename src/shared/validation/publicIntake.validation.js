const mongoose = require("mongoose");
const { EMAIL_FORMAT } = require("../../modules/booking-request/bookingRequest.validation");
const { isValidObjectIdParam } = require("../validation/objectIdParam");
const { consentContactFromBody } = require("../../modules/public-api/leadConsent");

const TELEMETRY_PAGE_MAX = 256;

const HANDYMAN_LIMITS = Object.freeze({
  name: 120,
  email: 254,
  phone: 40,
  message: 5000,
  serviceTitle: 120,
  serviceTitleCount: 20,
});

class PublicIntakeValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "PublicIntakeValidationError";
  }
}

function assertString(value, max, fieldLabel) {
  if (typeof value !== "string") {
    throw new PublicIntakeValidationError(`Invalid ${fieldLabel}`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new PublicIntakeValidationError(`Invalid ${fieldLabel}`);
  }
  if (trimmed.length > max) {
    throw new PublicIntakeValidationError(`Invalid ${fieldLabel}`);
  }
  return trimmed;
}

function normalizeTelemetryPageInput(page) {
  if (typeof page !== "string" || !page.startsWith("/")) {
    throw new PublicIntakeValidationError("Invalid page");
  }
  let path = page.split("?")[0].split("#")[0];
  if (!path.startsWith("/")) {
    throw new PublicIntakeValidationError("Invalid page");
  }
  if (path.length > TELEMETRY_PAGE_MAX) {
    path = path.slice(0, TELEMETRY_PAGE_MAX);
  }
  return path;
}

function validateHandymanInquiryBody(body = {}) {
  const name = assertString(body.name, HANDYMAN_LIMITS.name, "name");
  const email = assertString(body.email, HANDYMAN_LIMITS.email, "email");
  if (!EMAIL_FORMAT.test(email)) {
    throw new PublicIntakeValidationError("Invalid email");
  }
  const phone = assertString(body.phone, HANDYMAN_LIMITS.phone, "phone");
  const message = assertString(body.message, HANDYMAN_LIMITS.message, "message");

  let selectedServiceTitles = body.selectedServiceTitles;
  if (selectedServiceTitles === undefined || selectedServiceTitles === null) {
    selectedServiceTitles = [];
  }
  if (!Array.isArray(selectedServiceTitles)) {
    throw new PublicIntakeValidationError("Invalid selectedServiceTitles");
  }
  if (selectedServiceTitles.length > HANDYMAN_LIMITS.serviceTitleCount) {
    throw new PublicIntakeValidationError("Invalid selectedServiceTitles");
  }
  const titles = selectedServiceTitles.map((title, index) => {
    if (typeof title !== "string") {
      throw new PublicIntakeValidationError("Invalid selectedServiceTitles");
    }
    const trimmed = title.trim();
    if (!trimmed || trimmed.length > HANDYMAN_LIMITS.serviceTitle) {
      throw new PublicIntakeValidationError("Invalid selectedServiceTitles");
    }
    return trimmed;
  });

  return {
    name,
    email,
    phone,
    message,
    selectedServiceTitles: titles,
  };
}

const LEGACY_DS_LIMITS = Object.freeze({
  name: 120,
  email: 254,
  message: 5000,
  review: 1000,
});

function rejectObjectField(value, fieldLabel) {
  if (value !== null && typeof value === "object") {
    throw new PublicIntakeValidationError(`Invalid ${fieldLabel}`);
  }
}

function assertObjectIdString(value, fieldLabel) {
  rejectObjectField(value, fieldLabel);
  const id = assertString(value, 24, fieldLabel);
  if (!isValidObjectIdParam(id)) {
    throw new PublicIntakeValidationError(`Invalid ${fieldLabel}`);
  }
  return id;
}

function assertIntegerRating(value) {
  if (typeof value === "number" && Number.isInteger(value)) {
    if (value >= 1 && value <= 5) return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    if (n >= 1 && n <= 5) return n;
  }
  throw new PublicIntakeValidationError("Invalid rating");
}

function attachOptionalConsent(source, target) {
  const consentContact = consentContactFromBody(source);
  if (consentContact !== undefined) {
    target.consentContact = consentContact;
  }
  if (
    source &&
    typeof source === "object" &&
    Object.prototype.hasOwnProperty.call(source, "consent")
  ) {
    const raw = source.consent;
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      target.consent = raw;
    }
  }
}

function validateDataScientistContactBody(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new PublicIntakeValidationError("Invalid body");
  }
  const name = assertString(body.name, LEGACY_DS_LIMITS.name, "name");
  const email = assertString(body.email, LEGACY_DS_LIMITS.email, "email");
  if (!EMAIL_FORMAT.test(email)) {
    throw new PublicIntakeValidationError("Invalid email");
  }
  const message = assertString(body.message, LEGACY_DS_LIMITS.message, "message");
  const portfolioId = assertObjectIdString(body.portfolioId, "portfolioId");
  const out = { name, email, message, portfolioId };
  attachOptionalConsent(body, out);
  return out;
}

function validateDataScientistTestimonialBody(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new PublicIntakeValidationError("Invalid body");
  }
  const name = assertString(body.name, LEGACY_DS_LIMITS.name, "name");
  const email = assertString(body.email, LEGACY_DS_LIMITS.email, "email");
  if (!EMAIL_FORMAT.test(email)) {
    throw new PublicIntakeValidationError("Invalid email");
  }
  const rating = assertIntegerRating(body.rating);
  const review = assertString(body.review, LEGACY_DS_LIMITS.review, "review");
  return { name, email, rating, review };
}

function validateLegacyVendorReviewBody(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new PublicIntakeValidationError("Invalid body");
  }
  const name = assertString(body.name, LEGACY_DS_LIMITS.name, "name");
  const feedback = assertString(body.feedback, LEGACY_DS_LIMITS.message, "feedback");
  const out = { name, feedback };
  if (body.rating !== undefined && body.rating !== null && body.rating !== "") {
    out.rating = assertIntegerRating(body.rating);
  }
  return out;
}

function validateLegacyVendorIdParam(vendorId) {
  if (!isValidObjectIdParam(String(vendorId || ""))) {
    throw new PublicIntakeValidationError("Invalid vendorId");
  }
  return String(vendorId).trim();
}

const EDIT_LOG_LIMITS = Object.freeze({
  userId: 128,
  name: LEGACY_DS_LIMITS.name,
  email: LEGACY_DS_LIMITS.email,
  portfolioID: 64,
  portfolioType: 64,
  sessionId: 128,
  element: 256,
  mouseEventsMax: 1000,
});

const MOUSE_EVENT_ALLOWED = new Set(["click", "hover", "move"]);
const EDIT_LOG_ACTIONS = new Set(["created", "updated", "deleted"]);
const EDIT_LOG_BODY_KEYS = new Set([
  "userId",
  "name",
  "email",
  "portfolioID",
  "portfolioType",
  "action",
  "sessionId",
  "mouseInfo",
  "timestamp",
]);

function optionalNullableString(value, max, fieldLabel) {
  if (value === null) return null;
  if (value === undefined) return undefined;
  return assertString(value, max, fieldLabel);
}

function assertFiniteNumber(value, fieldLabel) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new PublicIntakeValidationError(`Invalid ${fieldLabel}`);
  }
  return value;
}

function validatePortfolioEditMouseEvent(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new PublicIntakeValidationError("Invalid mouseInfo");
  }
  for (const key of Object.keys(entry)) {
    if (!["x", "y", "event", "element", "timestamp"].includes(key)) {
      throw new PublicIntakeValidationError("Invalid mouseInfo");
    }
  }
  const out = {
    x: assertFiniteNumber(entry.x, "mouseInfo"),
    y: assertFiniteNumber(entry.y, "mouseInfo"),
    event: assertString(entry.event, 16, "mouseInfo"),
    element: assertString(entry.element, EDIT_LOG_LIMITS.element, "mouseInfo"),
  };
  if (!MOUSE_EVENT_ALLOWED.has(out.event)) {
    throw new PublicIntakeValidationError("Invalid mouseInfo");
  }
  if (entry.timestamp !== undefined && entry.timestamp !== null) {
    const ts = new Date(entry.timestamp);
    if (Number.isNaN(ts.getTime())) {
      throw new PublicIntakeValidationError("Invalid mouseInfo");
    }
    out.timestamp = ts;
  }
  return out;
}

function validatePortfolioEditLogBody(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new PublicIntakeValidationError("Invalid body");
  }
  for (const key of Object.keys(body)) {
    if (!EDIT_LOG_BODY_KEYS.has(key)) {
      throw new PublicIntakeValidationError("Invalid field");
    }
  }

  const userId = assertString(body.userId, EDIT_LOG_LIMITS.userId, "userId");
  const portfolioType = assertString(
    body.portfolioType,
    EDIT_LOG_LIMITS.portfolioType,
    "portfolioType"
  );
  const name = optionalNullableString(body.name, EDIT_LOG_LIMITS.name, "name");
  const email = optionalNullableString(body.email, EDIT_LOG_LIMITS.email, "email");
  if (typeof email === "string" && !EMAIL_FORMAT.test(email)) {
    throw new PublicIntakeValidationError("Invalid email");
  }

  let portfolioID = body.portfolioID;
  if (portfolioID === null) {
    portfolioID = null;
  } else if (portfolioID === undefined || portfolioID === "") {
    portfolioID = undefined;
  } else {
    portfolioID = assertObjectIdString(portfolioID, "portfolioID");
  }

  let action = "created";
  if (body.action !== undefined) {
    action = assertString(body.action, 32, "action");
    if (!EDIT_LOG_ACTIONS.has(action)) {
      throw new PublicIntakeValidationError("Invalid action");
    }
  }

  let sessionId;
  if (body.sessionId !== undefined) {
    sessionId = assertString(body.sessionId, EDIT_LOG_LIMITS.sessionId, "sessionId");
  }

  let mouseInfo = [];
  if (body.mouseInfo !== undefined) {
    if (!Array.isArray(body.mouseInfo)) {
      throw new PublicIntakeValidationError("Invalid mouseInfo");
    }
    if (body.mouseInfo.length > EDIT_LOG_LIMITS.mouseEventsMax) {
      throw new PublicIntakeValidationError("Invalid mouseInfo");
    }
    mouseInfo = body.mouseInfo.map((entry) => validatePortfolioEditMouseEvent(entry));
  }

  let timestamp = new Date();
  if (body.timestamp !== undefined) {
    timestamp = new Date(body.timestamp);
    if (Number.isNaN(timestamp.getTime())) {
      throw new PublicIntakeValidationError("Invalid timestamp");
    }
  }

  return {
    userId,
    name,
    email,
    portfolioID,
    portfolioType,
    action,
    sessionId,
    mouseInfo,
    timestamp,
  };
}

function validateProjectManagerContactBody(body = {}) {
  return validateDataScientistContactBody(body);
}

module.exports = {
  HANDYMAN_LIMITS,
  LEGACY_DS_LIMITS,
  TELEMETRY_PAGE_MAX,
  PublicIntakeValidationError,
  normalizeTelemetryPageInput,
  validateHandymanInquiryBody,
  validateDataScientistContactBody,
  validateDataScientistTestimonialBody,
  validateLegacyVendorReviewBody,
  validateLegacyVendorIdParam,
  EDIT_LOG_LIMITS,
  validatePortfolioEditLogBody,
  validateProjectManagerContactBody,
};