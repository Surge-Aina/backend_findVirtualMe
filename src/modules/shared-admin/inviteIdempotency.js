const crypto = require("crypto");
const {
  CREATE_INVITE_OPERATION,
  SharedAdminInviteIdempotency,
} = require("./models/SharedAdminInviteIdempotency");

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function idempotencyKeyReused(detail = "Idempotency-Key was already used for a different request") {
  const err = new Error(detail);
  err.status = 422;
  err.code = "idempotency_key_reused";
  throw err;
}

function idempotencyInProgress(detail = "A request with this Idempotency-Key is still in progress") {
  const err = new Error(detail);
  err.status = 409;
  err.code = "idempotency_in_progress";
  throw err;
}

function hashRequestBody(body) {
  return crypto.createHash("sha256").update(JSON.stringify(body || {})).digest("hex");
}

async function findIdempotencyRecord(orgId, idempotencyKey) {
  const key = cleanString(idempotencyKey);
  if (!key) return null;
  return SharedAdminInviteIdempotency.findOne({
    org: orgId,
    operation: CREATE_INVITE_OPERATION,
    idempotencyKey: key,
  }).lean();
}

async function reserveInviteCreateIdempotency({ orgId, idempotencyKey, requestHash }) {
  const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
  try {
    await SharedAdminInviteIdempotency.create({
      org: orgId,
      operation: CREATE_INVITE_OPERATION,
      idempotencyKey,
      requestHash,
      status: "pending",
      expiresAt,
    });
    return { reserved: true };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const existing = await findIdempotencyRecord(orgId, idempotencyKey);
    if (!existing) throw idempotencyInProgress();
    if (existing.requestHash !== requestHash) {
      throw idempotencyKeyReused();
    }
    if (existing.status === "completed") {
      return { reserved: false, replay: existing.responseBody };
    }
    throw idempotencyInProgress();
  }
}

async function completeInviteCreateIdempotency(orgId, idempotencyKey, responseBody) {
  const updated = await SharedAdminInviteIdempotency.findOneAndUpdate(
    { org: orgId, operation: CREATE_INVITE_OPERATION, idempotencyKey, status: "pending" },
    { $set: { status: "completed", responseBody } },
    { new: true }
  );
  if (!updated) {
    const existing = await findIdempotencyRecord(orgId, idempotencyKey);
    if (existing?.status === "completed") {
      return existing.responseBody;
    }
  }
  return responseBody;
}

function stripAcceptUrlForReplay(body) {
  if (!body || typeof body !== "object") return body;
  const { acceptUrl, ...rest } = body;
  return rest;
}

module.exports = {
  IDEMPOTENCY_TTL_MS,
  hashRequestBody,
  reserveInviteCreateIdempotency,
  completeInviteCreateIdempotency,
  stripAcceptUrlForReplay,
};