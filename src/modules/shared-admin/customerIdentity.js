const { parsePhoneNumberFromString } = require("libphonenumber-js");

const DEFAULT_PHONE_REGION = "US";

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function normalizeCustomerEmail(raw) {
  const email = cleanString(raw).toLowerCase();
  if (!email) return "";
  if (!email.includes("@") || email.length > 320) {
    const err = new Error("email must be a valid address");
    err.status = 422;
    err.code = "unprocessable_entity";
    throw err;
  }
  return email;
}

function normalizeCustomerPhoneE164(raw, defaultRegion = DEFAULT_PHONE_REGION) {
  const trimmed = cleanString(raw);
  if (!trimmed) return "";
  const hasLeadingPlus = trimmed.startsWith("+");
  const parsed = parsePhoneNumberFromString(
    trimmed,
    hasLeadingPlus ? undefined : defaultRegion
  );
  if (!parsed || !parsed.isValid()) {
    const err = new Error("phone must be a valid number");
    err.status = 422;
    err.code = "unprocessable_entity";
    throw err;
  }
  return parsed.format("E.164");
}

function phoneDigitsMatchE164(storedPhone, phoneE164) {
  if (!storedPhone || !phoneE164) return false;
  const trimmed = cleanString(storedPhone);
  if (trimmed === phoneE164) return true;
  try {
    const hasLeadingPlus = trimmed.startsWith("+");
    const parsed = parsePhoneNumberFromString(
      trimmed,
      hasLeadingPlus ? undefined : DEFAULT_PHONE_REGION
    );
    return Boolean(parsed && parsed.isValid() && parsed.format("E.164") === phoneE164);
  } catch (_err) {
    return false;
  }
}

module.exports = {
  normalizeCustomerEmail,
  normalizeCustomerPhoneE164,
  phoneDigitsMatchE164,
};