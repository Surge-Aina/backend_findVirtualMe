const {
  CREATE_ORDER_OPERATION,
  SharedAdminOrderCreateIdempotency,
} = require("./models/SharedAdminOrderCreateIdempotency");

const IDEMPOTENCY_KEY_MAX_LENGTH = 255;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_WAIT_MS = 30_000;
const IDEMPOTENCY_POLL_MS = 25;

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function validationError(message, field) {
  const err = new Error(message);
  err.status = 422;
  err.code = "unprocessable_entity";
  if (field) err.field = field;
  return err;
}

function idempotencyKeyReused(detail = "Idempotency-Key was already used with a different request body") {
  const err = new Error(detail);
  err.status = 422;
  err.code = "idempotency_key_reused";
  return err;
}

function idempotencyInProgress(detail = "A request with this Idempotency-Key is still in progress") {
  const err = new Error(detail);
  err.status = 409;
  err.code = "idempotency_in_progress";
  return err;
}

function validateIdempotencyKey(raw) {
  const key = cleanString(raw);
  if (!key) return "";
  if (key.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    throw validationError(
      `Idempotency-Key cannot exceed ${IDEMPOTENCY_KEY_MAX_LENGTH} characters`,
      "Idempotency-Key"
    );
  }
  return key;
}

async function findCreateOrderIdempotency(orgId, idempotencyKey) {
  const key = cleanString(idempotencyKey);
  if (!key) return null;
  return SharedAdminOrderCreateIdempotency.findOne({
    org: orgId,
    operation: CREATE_ORDER_OPERATION,
    idempotencyKey: key,
  }).lean();
}

function recordCompleted(record) {
  return record && record.status === "completed" && record.responseBody != null;
}

async function waitForCompletedCreateIdempotency(orgId, idempotencyKey, requestHash) {
  const deadline = Date.now() + IDEMPOTENCY_WAIT_MS;
  while (Date.now() < deadline) {
    const existing = await findCreateOrderIdempotency(orgId, idempotencyKey);
    if (!existing) break;
    if (existing.requestHash !== requestHash) throw idempotencyKeyReused();
    if (recordCompleted(existing)) {
      return JSON.parse(JSON.stringify(existing.responseBody));
    }
    if (existing.status !== "pending") break;
    await new Promise((resolve) => setTimeout(resolve, IDEMPOTENCY_POLL_MS));
  }
  throw idempotencyInProgress();
}

async function reserveCreateOrderIdempotency({ orgId, idempotencyKey, requestHash }) {
  const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);
  try {
    await SharedAdminOrderCreateIdempotency.create({
      org: orgId,
      operation: CREATE_ORDER_OPERATION,
      idempotencyKey,
      requestHash,
      status: "pending",
      responseBody: null,
      expiresAt,
    });
    return { reserved: true };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const existing = await findCreateOrderIdempotency(orgId, idempotencyKey);
    if (!existing) {
      const replay = await waitForCompletedCreateIdempotency(orgId, idempotencyKey, requestHash);
      return { reserved: false, replay };
    }
    if (existing.requestHash !== requestHash) throw idempotencyKeyReused();
    if (recordCompleted(existing)) {
      return { reserved: false, replay: JSON.parse(JSON.stringify(existing.responseBody)) };
    }
    const replay = await waitForCompletedCreateIdempotency(orgId, idempotencyKey, requestHash);
    return { reserved: false, replay };
  }
}

async function completeCreateOrderIdempotency(orgId, idempotencyKey, responseBody) {
  const snapshot = JSON.parse(JSON.stringify(responseBody));
  const updated = await SharedAdminOrderCreateIdempotency.findOneAndUpdate(
    {
      org: orgId,
      operation: CREATE_ORDER_OPERATION,
      idempotencyKey,
      status: "pending",
    },
    { $set: { status: "completed", responseBody: snapshot } },
    { new: true }
  );
  if (updated) return snapshot;
  const existing = await findCreateOrderIdempotency(orgId, idempotencyKey);
  if (existing && recordCompleted(existing)) {
    return JSON.parse(JSON.stringify(existing.responseBody));
  }
  return snapshot;
}

async function abandonCreateOrderIdempotency(orgId, idempotencyKey) {
  await SharedAdminOrderCreateIdempotency.deleteOne({
    org: orgId,
    operation: CREATE_ORDER_OPERATION,
    idempotencyKey,
    status: "pending",
  });
}

module.exports = {
  IDEMPOTENCY_KEY_MAX_LENGTH,
  validateIdempotencyKey,
  reserveCreateOrderIdempotency,
  completeCreateOrderIdempotency,
  abandonCreateOrderIdempotency,
  findCreateOrderIdempotency,
  idempotencyKeyReused,
};