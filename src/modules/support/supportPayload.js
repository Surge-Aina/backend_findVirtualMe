const { isValidObjectIdParam } = require("../../shared/validation/objectIdParam");

const CLIENT_SUPPORT_FIELDS = Object.freeze([
  "name",
  "email",
  "phone",
  "requestType",
  "portfolioId",
  "message",
]);

function normalizeOptionalPortfolioId(portfolioId) {
  if (portfolioId === undefined || portfolioId === null) return undefined;
  const trimmed = String(portfolioId).trim();
  if (!trimmed) return undefined;
  const hexOnly = /^[a-fA-F0-9]+$/.test(trimmed);
  if (hexOnly) {
    if (!isValidObjectIdParam(trimmed)) {
      return { error: "Invalid portfolio identifier" };
    }
    return { value: trimmed };
  }
  return { value: trimmed };
}

function buildSupportTicketPayload(body = {}, { userId = null, userStatus = "Guest User" } = {}) {
  const payload = {};
  for (const key of CLIENT_SUPPORT_FIELDS) {
    if (body[key] !== undefined && body[key] !== null) {
      payload[key] = body[key];
    }
  }

  const portfolioNorm = normalizeOptionalPortfolioId(payload.portfolioId);
  if (portfolioNorm && portfolioNorm.error) {
    return { error: portfolioNorm.error, status: 400 };
  }
  if (portfolioNorm && portfolioNorm.value !== undefined) {
    payload.portfolioId = portfolioNorm.value;
  } else {
    delete payload.portfolioId;
  }

  if (!payload.name || !payload.email || !payload.message) {
    return { error: "Name, email, and message are required", status: 400 };
  }

  return {
    payload: {
      ...payload,
      userStatus,
      userId,
    },
  };
}

module.exports = {
  CLIENT_SUPPORT_FIELDS,
  buildSupportTicketPayload,
  normalizeOptionalPortfolioId,
};