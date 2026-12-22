const SharedAdminIntegrationsIdempotency = require("../models/SharedAdminIntegrationsIdempotency");
const { sealSecret, openSecret } = require("./integrationsCrypto");

const CREATE_INTEGRATION_OPERATION = "integrations.create";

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

async function findIdempotencyRecord(orgId, operation, idempotencyKey) {
  const key = cleanString(idempotencyKey);
  if (!key) return null;
  return SharedAdminIntegrationsIdempotency.findOne({ org: orgId, operation, idempotencyKey: key }).lean();
}

async function reserveIntegrationsIdempotency({ orgId, operation, idempotencyKey, requestHash }) {
  try {
    await SharedAdminIntegrationsIdempotency.create({
      org: orgId,
      operation,
      idempotencyKey,
      requestHash,
      status: "pending",
    });
    return true;
  } catch (err) {
    if (err?.code !== 11000) throw err;
    const existing = await findIdempotencyRecord(orgId, operation, idempotencyKey);
    if (!existing) throw idempotencyInProgress();
    if (existing.requestHash !== requestHash) idempotencyKeyReused();
    if (existing.status === "completed" && existing.responseBody != null) {
      return { replay: existing.responseBody };
    }
    throw idempotencyInProgress();
  }
}

async function completeIntegrationsIdempotency(orgId, operation, idempotencyKey, responseBody) {
  const updated = await SharedAdminIntegrationsIdempotency.findOneAndUpdate(
    { org: orgId, operation, idempotencyKey, status: "pending" },
    { $set: { status: "completed", responseBody } },
    { new: true }
  );
  if (!updated) {
    const existing = await findIdempotencyRecord(orgId, operation, idempotencyKey);
    if (existing?.status === "completed" && existing.responseBody != null) {
      return existing.responseBody;
    }
    throw idempotencyInProgress();
  }
  return responseBody;
}

function sealCreateIntegrationIdempotencyBody(response) {
  if (!response || response.inboundWebhookSecret == null) return response;
  const { inboundWebhookSecret, ...rest } = response;
  return {
    ...rest,
    inboundWebhookSecretSealed: sealSecret(inboundWebhookSecret),
  };
}

function openCreateIntegrationIdempotencyBody(stored) {
  if (!stored) return stored;
  if (!stored.inboundWebhookSecretSealed) return stored;
  const { inboundWebhookSecretSealed, ...rest } = stored;
  return {
    ...rest,
    inboundWebhookSecret: openSecret(inboundWebhookSecretSealed),
  };
}

async function abandonIntegrationsIdempotency(orgId, operation, idempotencyKey) {
  await SharedAdminIntegrationsIdempotency.deleteOne({
    org: orgId,
    operation,
    idempotencyKey,
    status: "pending",
  });
}

module.exports = {
  CREATE_INTEGRATION_OPERATION,
  reserveIntegrationsIdempotency,
  completeIntegrationsIdempotency,
  abandonIntegrationsIdempotency,
  findIdempotencyRecord,
  sealCreateIntegrationIdempotencyBody,
  openCreateIntegrationIdempotencyBody,
};