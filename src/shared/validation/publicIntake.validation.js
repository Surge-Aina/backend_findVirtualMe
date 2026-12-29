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
};