const crypto = require("crypto");
const {
  CREATE_OPERATION,
  SharedAdminCustomerIdempotency,
} = require("./models/SharedAdminCustomerIdempotency");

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

function idempotencyRecordCompleted(record) {
  return record && record.status === "completed";
}

function hashRequestBody(body) {
  return crypto.createHash("sha256").update(JSON.stringify(body || {})).digest("hex");
}

async function findIdempotencyRecord(orgId, operation, idempotencyKey) {
  const key = cleanString(idempotencyKey);
  if (!key) return null;
  return SharedAdminCustomerIdempotency.findOne({
    org: orgId,
    operation,
    idempotencyKey: key,
  }).lean();
}

async function reserveCustomerCreateIdempotency({ orgId, idempotencyKey, scopeKey, requestHash }) {
  try {
    await SharedAdminCustomerIdempotency.create({
      org: orgId,
      operation: CREATE_OPERATION,
      idempotencyKey,
      scopeKey,
      requestHash,
      status: "pending",
    });
    return { reserved: true };
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const existing = await findIdempotencyRecord(orgId, CREATE_OPERATION, idempotencyKey);
    if (!existing) throw idempotencyInProgress();
    if (existing.requestHash !== requestHash) {
      throw idempotencyKeyReused();
    }
    if (idempotencyRecordCompleted(existing)) {
      return { reserved: false, replay: existing.responseBody };
    }
    throw idempotencyInProgress();
  }
}

async function completeCustomerCreateIdempotency(orgId, idempotencyKey, responseBody) {
  const updated = await SharedAdminCustomerIdempotency.findOneAndUpdate(
    { org: orgId, operation: CREATE_OPERATION, idempotencyKey, status: "pending" },
    { $set: { status: "completed", responseBody } },
    { new: true }
  );
  if (!updated) {
    const existing = await findIdempotencyRecord(orgId, CREATE_OPERATION, idempotencyKey);
    if (existing && idempotencyRecordCompleted(existing)) {
      return existing.responseBody;
    }
  }
  return responseBody;
}

async function abandonCustomerCreateIdempotency(orgId, idempotencyKey) {
  await SharedAdminCustomerIdempotency.deleteOne({
    org: orgId,
    operation: CREATE_OPERATION,
    idempotencyKey,
    status: "pending",
  });
}

module.exports = {
  CREATE_OPERATION,
  hashRequestBody,
  reserveCustomerCreateIdempotency,
  completeCustomerCreateIdempotency,
  abandonCustomerCreateIdempotency,
};