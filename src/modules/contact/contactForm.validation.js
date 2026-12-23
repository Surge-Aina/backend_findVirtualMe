const { EMAIL_FORMAT } = require("../booking-request/bookingRequest.validation");

const LIMITS = Object.freeze({
  name: 120,
  email: 254,
  message: 2000,
});

class ContactFormValidationError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "ContactFormValidationError";
    this.details = details;
  }
}

function requireTrimmedString(value, max, field) {
  if (typeof value !== "string") {
    throw new ContactFormValidationError(`${field} must be a string`, { field });
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new ContactFormValidationError(`${field} is required`, { field });
  }
  if (trimmed.length > max) {
    throw new ContactFormValidationError(`${field} exceeds maximum length`, { field, max });
  }
  return trimmed;
}

function validatePublicContactFields(body) {
  const name = requireTrimmedString(body.name, LIMITS.name, "name");
  const email = requireTrimmedString(body.email, LIMITS.email, "email");
  if (!EMAIL_FORMAT.test(email)) {
    throw new ContactFormValidationError("email must be a valid address", { field: "email" });
  }
  const message = requireTrimmedString(body.message, LIMITS.message, "message");
  return { name, email, message };
}

module.exports = {
  LIMITS,
  ContactFormValidationError,
  validatePublicContactFields,
};