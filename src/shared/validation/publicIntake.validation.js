const { EMAIL_FORMAT } = require("../../modules/booking-request/bookingRequest.validation");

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

module.exports = {
  HANDYMAN_LIMITS,
  TELEMETRY_PAGE_MAX,
  PublicIntakeValidationError,
  normalizeTelemetryPageInput,
  validateHandymanInquiryBody,
};