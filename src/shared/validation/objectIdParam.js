const mongoose = require("mongoose");

/**
 * Strict 24-char hex ObjectId check (matches /api/contact portfolio resolution in #237).
 */
function isValidObjectIdParam(id) {
  if (typeof id !== "string") return false;
  const trimmed = id.trim();
  return mongoose.Types.ObjectId.isValid(trimmed) && /^[a-fA-F0-9]{24}$/.test(trimmed);
}

function normalizeObjectIdParam(id) {
  if (!isValidObjectIdParam(id)) return null;
  return id.trim();
}

module.exports = {
  isValidObjectIdParam,
  normalizeObjectIdParam,
};