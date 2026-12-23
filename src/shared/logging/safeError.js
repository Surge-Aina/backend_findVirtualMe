const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const MAX_MESSAGE_LENGTH = 500;

function redactPhonesInText(text) {
  return String(text).replace(/\+?\d[\d\s().-]{5,}\d/g, (match) => {
    const digits = match.replace(/\D/g, "");
    return digits.length >= 7 ? "[REDACTED_PHONE]" : match;
  });
}

function redactMessage(message) {
  if (message === undefined || message === null) return "";
  let text = String(message);
  if (text.length > MAX_MESSAGE_LENGTH) {
    text = `${text.slice(0, MAX_MESSAGE_LENGTH)}…`;
  }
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

function safeErrorForLog(err) {
  if (err === undefined || err === null) {
    return { message: "unknown_error" };
  }

  if (typeof err !== "object") {
    return { message: redactMessage(err) };
  }

  const name = err.name ? String(err.name) : undefined;
  const base = pickDefined({
    name,
    code: err.code,
    status: err.status,
    message: err.message ? redactMessage(err.message) : undefined,
  });

  if (name === "ValidationError" && err.errors && typeof err.errors === "object") {
    base.fields = Object.keys(err.errors);
  }

  if (name === "CastError") {
    if (err.path !== undefined) base.path = String(err.path);
    if (err.kind !== undefined) base.kind = String(err.kind);
  }

  if (!Object.keys(base).length) {
    return { message: "unknown_error" };
  }

  return base;
}

module.exports = {
  safeErrorForLog,
  redactMessage,
};