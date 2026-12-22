const crypto = require("crypto");
const SharedAdminWebhookEndpoint = require("../models/SharedAdminWebhookEndpoint");
const SharedAdminWebhookDelivery = require("../models/SharedAdminWebhookDelivery");
const SharedAdminWebhookDeliveryAttempt = require("../models/SharedAdminWebhookDeliveryAttempt");
const SharedAdminIntegrationOutboxEvent = require("../models/SharedAdminIntegrationOutboxEvent");
const {
  assertSharedAdminIntegrationWebhookUrl,
  postSharedAdminIntegrationWebhook,
} = require("./integrationsWebhookUrls");
const { setWebhookTransport } = require("../../public-api/webhookUrls");
const {
  adminSignatureHeader,
  nextBackoffMs,
  MAX_ATTEMPTS,
  newEnvelopeId,
} = require("./adminWebhookSignature");
const { openSecret } = require("./integrationsCrypto");
const { endpointMatchesEvent } = require("./integrationsEventTypes");
const { INTEGRATIONS_API_VERSION } = require("./integrationsConstants");
const { DELIVERY_LOCK_MS, SWEEPER_INTERVAL_MS } = require("./integrationsConstants");
const { logIntegrationEvent } = require("./integrationsPii");

let sweeper = null;

const TEST_EVENT_MESSAGE = "This is a test event.";

function stringifyEnvelope(envelope) {
  return JSON.stringify(envelope);
}

function newAttemptPublicId() {
  return `att_${crypto.randomBytes(10).toString("base64url")}`;
}

function signingSecretsForEndpoint(endpoint) {
  const secrets = [openSecret(endpoint.secretSealed)];
  const expiresAt = endpoint.previousSecretExpiresAt ? new Date(endpoint.previousSecretExpiresAt) : null;
  if (endpoint.previousSecretSealed && expiresAt && expiresAt.getTime() > Date.now()) {
    secrets.push(openSecret(endpoint.previousSecretSealed));
  }
  return secrets;
}

function formatAttemptRow(doc) {
  if (!doc) return null;
  const publicId = doc.publicId || `att_${String(doc._id)}`;
  return {
    id: publicId,
    attemptNumber: doc.attemptNumber,
    trigger: doc.trigger,
    outcome: doc.outcome,
    httpStatus: doc.httpStatus ?? null,
    latencyMs: doc.latencyMs ?? null,
    error: doc.error ?? null,
    attemptedAt: doc.attemptedAt,
  };
}

async function fanOutDeliveriesForEnvelope(outboxDoc) {
  if (!outboxDoc) return [];
  const claimed = await SharedAdminIntegrationOutboxEvent.findOneAndUpdate(
    { _id: outboxDoc._id, fanOutStarted: false },
    { $set: { fanOutStarted: true } },
    { new: true }
  );
  if (!claimed) return [];
  const orgId = claimed.org;
  const envelope = claimed.envelope;
  const eventType = claimed.eventType;
  const rawBody = stringifyEnvelope(envelope);

  const endpoints = await SharedAdminWebhookEndpoint.find({
    org: orgId,
    enabled: true,
  }).lean();

  const created = [];
  for (const endpoint of endpoints) {
    if (!endpointMatchesEvent(endpoint.events, eventType)) continue;
    try {
      const delivery = await SharedAdminWebhookDelivery.create({
        org: orgId,
        endpointId: endpoint._id,
        endpointUrl: endpoint.url,
        envelopeId: envelope.id,
        eventType,
        status: "pending",
        attemptCount: 0,
        nextAttemptAt: new Date(),
        lockedUntil: null,
        nextAttemptTrigger: "initial",
        rawBody,
        envelopeSnapshot: envelope,
      });
      created.push(delivery);
    } catch (err) {
      if (err?.code === 11000) continue;
      await claimed.updateOne({ $set: { fanOutStarted: false } });
      throw err;
    }
  }
  return created;
}

async function recoverOutboxFanOutBacklog(limit = 10) {
  const rows = await SharedAdminIntegrationOutboxEvent.find({ fanOutStarted: false })
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean();
  for (const row of rows) {
    try {
      const doc = await SharedAdminIntegrationOutboxEvent.findById(row._id);
      await fanOutDeliveriesForEnvelope(doc);
    } catch (_err) {
      console.error("shared_admin_integration_outbox_fanout_recovery_error");
    }
  }
}

function testWebhookEnvelope(orgId, endpointId) {
  return {
    id: newEnvelopeId(),
    type: "webhook.test",
    createdAt: new Date().toISOString(),
    orgId: String(orgId),
    data: { endpointId: String(endpointId), message: TEST_EVENT_MESSAGE },
    apiVersion: INTEGRATIONS_API_VERSION,
  };
}

async function queueWebhookTestDelivery(orgId, endpointDoc) {
  assertSharedAdminIntegrationWebhookUrl(endpointDoc.url);
  const envelope = testWebhookEnvelope(orgId, endpointDoc._id);
  const rawBody = stringifyEnvelope(envelope);
  const delivery = await SharedAdminWebhookDelivery.create({
    org: orgId,
    endpointId: endpointDoc._id,
    endpointUrl: endpointDoc.url,
    envelopeId: envelope.id,
    eventType: "webhook.test",
    status: "pending",
    attemptCount: 0,
    nextAttemptAt: new Date(),
    lockedUntil: null,
    nextAttemptTrigger: "initial",
    rawBody,
    envelopeSnapshot: envelope,
  });
  return delivery;
}

async function attemptDelivery(delivery) {
  const endpoint = await SharedAdminWebhookEndpoint.findOne({
    _id: delivery.endpointId,
    org: delivery.org,
  });
  if (!endpoint || !endpoint.enabled) {
    delivery.status = "failed";
    delivery.rawBody = "";
    delivery.lockedUntil = null;
    delivery.nextAttemptAt = null;
    delivery.lastError = "endpoint_missing";
    await delivery.save();
    return delivery;
  }

  let secrets;
  try {
    secrets = signingSecretsForEndpoint(endpoint);
  } catch (_err) {
    delivery.status = "failed";
    delivery.rawBody = "";
    delivery.lockedUntil = null;
    delivery.nextAttemptAt = null;
    delivery.lastError = "secret_unavailable";
    await delivery.save();
    logIntegrationEvent({ deliveryId: String(delivery._id), reason: "secret_unavailable" });
    return delivery;
  }

  const trigger = delivery.nextAttemptTrigger || "initial";
  const nowSeconds = Math.floor(Date.now() / 1000);
  const previous = Number(delivery.lastSignedAt) || 0;
  const timestamp = String(nowSeconds > previous ? nowSeconds : previous + 1);
  delivery.lastSignedAt = Number(timestamp);
  delivery.attemptCount += 1;
  const rawBody = delivery.rawBody;

  const started = Date.now();
  let statusCode = 0;
  let blocked = false;
  let transportError = null;
  try {
    const sig = adminSignatureHeader(secrets, timestamp, rawBody);
    const response = await postSharedAdminIntegrationWebhook(endpoint.url, {
      headers: {
        "Content-Type": "application/json",
        "Admin-Signature": sig,
        "X-Api-Version": INTEGRATIONS_API_VERSION,
      },
      body: rawBody,
    });
    statusCode = response.status;
  } catch (err) {
    if (err && err.code === "ssrf_blocked") blocked = true;
    else transportError = err;
    statusCode = 0;
  }
  const latencyMs = Date.now() - started;
  delivery.lastLatencyMs = latencyMs;

  const attemptId = newAttemptPublicId();
  if (blocked) {
    delivery.lastHttpStatus = 0;
    delivery.lastError = "url_blocked";
    delivery.status = "failed";
    delivery.rawBody = "";
    delivery.lockedUntil = null;
    delivery.nextAttemptAt = null;
    await delivery.save();
    await SharedAdminWebhookDeliveryAttempt.create({
      org: delivery.org,
      deliveryId: delivery._id,
      attemptNumber: delivery.attemptCount,
      trigger,
      outcome: "failed",
      httpStatus: null,
      latencyMs,
      error: "url_blocked",
      attemptedAt: new Date(),
      publicId: attemptId,
    });
    return delivery;
  }

  delivery.lastHttpStatus = statusCode || null;
  const ok = statusCode >= 200 && statusCode < 300;
  const errorText = ok
    ? null
    : statusCode
      ? `HTTP ${statusCode}`
      : transportError
        ? "Network error"
        : "delivery_failed";

  await SharedAdminWebhookDeliveryAttempt.create({
    org: delivery.org,
    deliveryId: delivery._id,
    attemptNumber: delivery.attemptCount,
    trigger,
    outcome: ok ? "delivered" : "failed",
    httpStatus: statusCode || null,
    latencyMs,
    error: errorText,
    attemptedAt: new Date(),
    publicId: attemptId,
  });

  if (ok) {
    delivery.status = "delivered";
    delivery.lastError = null;
    delivery.rawBody = "";
    delivery.nextAttemptAt = null;
    delivery.lockedUntil = null;
    delivery.nextAttemptTrigger = "initial";
    await delivery.save();
    return delivery;
  }

  delivery.lastError = errorText;
  const delay = nextBackoffMs(delivery.attemptCount);
  if (delay === null || delivery.attemptCount >= MAX_ATTEMPTS) {
    delivery.status = "failed";
    delivery.rawBody = "";
    delivery.nextAttemptAt = null;
    delivery.lockedUntil = null;
  } else {
    delivery.status = "pending";
    delivery.nextAttemptAt = new Date(Date.now() + delay);
    delivery.lockedUntil = null;
    delivery.nextAttemptTrigger = "automatic_retry";
  }
  await delivery.save();
  return delivery;
}

async function processDueDeliveries(limit = 20) {
  const now = new Date();
  let processed = 0;
  for (let i = 0; i < limit; i += 1) {
    const delivery = await SharedAdminWebhookDelivery.findOneAndUpdate(
      {
        status: "pending",
        nextAttemptAt: { $lte: now },
        $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
      },
      { $set: { lockedUntil: new Date(Date.now() + DELIVERY_LOCK_MS) } },
      { sort: { nextAttemptAt: 1 }, new: true }
    );
    if (!delivery) break;
    try {
      await attemptDelivery(delivery);
    } catch (_err) {
      console.error("shared_admin_integration_delivery_error");
    }
    processed += 1;
  }
  return processed;
}

function startSharedAdminIntegrationsDeliverySweeper() {
  if (sweeper) return;
  sweeper = setInterval(() => {
    recoverOutboxFanOutBacklog()
      .then(() => processDueDeliveries())
      .catch(() => {
        console.error("shared_admin_integration_sweeper_error");
      });
  }, SWEEPER_INTERVAL_MS);
  if (typeof sweeper.unref === "function") sweeper.unref();
}

function stopSharedAdminIntegrationsDeliverySweeper() {
  if (sweeper) clearInterval(sweeper);
  sweeper = null;
}

module.exports = {
  fanOutDeliveriesForEnvelope,
  recoverOutboxFanOutBacklog,
  queueWebhookTestDelivery,
  attemptDelivery,
  processDueDeliveries,
  startSharedAdminIntegrationsDeliverySweeper,
  stopSharedAdminIntegrationsDeliverySweeper,
  setWebhookTransport,
  formatAttemptRow,
  testWebhookEnvelope,
  TEST_EVENT_MESSAGE,
};