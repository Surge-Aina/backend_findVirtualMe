const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const MAX_MESSAGE_LENGTH = 500;

const FOR_VALUE_QUOTED = /for value\s+"[^"]*"/gi;
const FOR_VALUE_OBJECT = /for value\s+\{[\s\S]*?\}(?=\s*\(type|\s+at\s+path|\s*$)/gi;
const FOR_VALUE_TRAILING = /for value\s+[^\n]+?(?=\s+at\s+path|$)/gi;

function redactPhonesInText(text) {
  return String(text).replace(/\+?\d[\d\s().-]{5,}\d/g, (match) => {
    const digits = match.replace(/\D/g, "");
    return digits.length >= 7 ? "[REDACTED_PHONE]" : match;
  });
}

function redactEmbeddedSubmittedValues(text) {
  return String(text)
    .replace(FOR_VALUE_QUOTED, 'for value "[REDACTED]"')
    .replace(FOR_VALUE_OBJECT, "for value [REDACTED]")
    .replace(FOR_VALUE_TRAILING, "for value [REDACTED]");
}

function redactMessage(message) {
  if (message === undefined || message === null) return "";
  let text = String(message);
  if (text.length > MAX_MESSAGE_LENGTH) {
    text = `${text.slice(0, MAX_MESSAGE_LENGTH)}…`;
  }
  text = redactEmbeddedSubmittedValues(text);
  text = text.replace(EMAIL_PATTERN, "[REDACTED_EMAIL]");
  return redactPhonesInText(text);
}

function pickDefined(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function isValidationError(err) {
  if (!err || typeof err !== "object") return false;
  if (err.name === "ValidationError") return true;
  return Boolean(err.errors && typeof err.errors === "object" && Object.keys(err.errors).length);
}

function isCastError(err) {
  return Boolean(err && typeof err === "object" && err.name === "CastError");
}

function validationErrorFields(err) {
  if (!err?.errors || typeof err.errors !== "object") return [];
  return [...new Set(Object.keys(err.errors))].sort();
}

function safeErrorForLog(err) {
  if (err === undefined || err === null) {
    return { message: "unknown_error" };
  }

  if (typeof err !== "object") {
    return { message: redactMessage(err) };
  }

  const name = err.name ? String(err.name) : undefined;

  if (isValidationError(err)) {
    const fields = validationErrorFields(err);
    return pickDefined({
      name: name || "ValidationError",
      code: err.code,
      status: err.status,
      message: "Validation failed",
      ...(fields.length ? { fields } : {}),
    });
  }

  if (isCastError(err)) {
    return pickDefined({
      name: "CastError",
      code: err.code,
      status: err.status,
      message: "Cast failed",
      path: err.path !== undefined ? String(err.path) : undefined,
      kind: err.kind !== undefined ? String(err.kind) : undefined,
    });
  }

  const base = pickDefined({
    name,
    code: err.code,
    status: err.status,
    message: err.message ? redactMessage(err.message) : undefined,
  });

  if (!Object.keys(base).length) {
    return { message: "unknown_error" };
  }

  return base;
}

module.exports = {
  safeErrorForLog,
  redactMessage,
};