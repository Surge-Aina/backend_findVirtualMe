const crypto = require("crypto");
const mongoose = require("mongoose");
const Portfolio = require("../../portfolios/models/Portfolio");
const usersRolesService = require("../usersRoles.service");
const { PERMISSION, permissionsForRole } = require("../permissionsCatalog");
const { assertSharedAdminIntegrationWebhookUrl } = require("./integrationsWebhookUrls");
const SharedAdminIntegration = require("../models/SharedAdminIntegration");
const SharedAdminAppIntegrationLink = require("../models/SharedAdminAppIntegrationLink");
const SharedAdminPartnerApiKey = require("../models/SharedAdminPartnerApiKey");
const SharedAdminWebhookEndpoint = require("../models/SharedAdminWebhookEndpoint");
const SharedAdminWebhookDelivery = require("../models/SharedAdminWebhookDelivery");
const SharedAdminWebhookDeliveryAttempt = require("../models/SharedAdminWebhookDeliveryAttempt");
const SharedAdminInboundIntegrationEvent = require("../models/SharedAdminInboundIntegrationEvent");
const SharedAdminIntegrationOutboxEvent = require("../models/SharedAdminIntegrationOutboxEvent");
const { WEBHOOK_EVENT_CATALOG, EVENT_TYPE_SET } = require("./integrationsEventTypes");
const { PROVIDER_PATTERN, MAX_WEBHOOK_ENDPOINTS_PER_ORG } = require("./integrationsConstants");
const {
  assertEncryptionConfigured,
  sealSecret,
  newInboundWebhookSecret,
  newEndpointSigningSecret,
  newPartnerApiKey,
  hashPartnerKey,
  last4,
} = require("./integrationsCrypto");
const { consumeWriteBudget } = require("./integrationsRateLimit");
const {
  CREATE_INTEGRATION_OPERATION,
  reserveIntegrationsIdempotency,
  completeIntegrationsIdempotency,
  abandonIntegrationsIdempotency,
  sealCreateIntegrationIdempotencyBody,
  openCreateIntegrationIdempotencyBody,
} = require("./integrationsIdempotency");
const { emitIntegrationEvent } = require("./integrationsEventBus");
const {
  attemptDelivery,
  queueWebhookTestDelivery,
  formatAttemptRow,
} = require("./integrationsDelivery");
const { sanitizeInboundEnvelope } = require("./integrationsPii");

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function serviceError(message, { status = 400, code = "bad_request", field } = {}) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (field) err.field = field;
  return err;
}

function encodeCursor(createdAt, id) {
  return Buffer.from(
    JSON.stringify({ createdAt: new Date(createdAt).toISOString(), id: String(id) }),
    "utf8"
  ).toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== "string") return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!parsed?.createdAt || !mongoose.isValidObjectId(parsed.id)) return null;
    return { createdAt: new Date(parsed.createdAt), id: parsed.id };
  } catch (_err) {
    return null;
  }
}

async function assertOrgPermission(orgId, actor, permission) {
  const org = await usersRolesService.getOrg(orgId, actor);
  const allowed = permissionsForRole(org.callerRole);
  if (!allowed.includes(permission)) {
    throw serviceError("Forbidden", { status: 403, code: "forbidden" });
  }
  return org;
}

function formatIntegration(doc) {
  return {
    id: String(doc._id),
    provider: doc.provider,
    externalRef: doc.externalRef,
    status: doc.status,
    keyLast4: doc.keyLast4,
    lastTestAt: doc.lastTestAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function formatAppLink(doc) {
  return {
    integrationId: String(doc.integrationId),
    appId: String(doc.appId),
    externalRef: doc.externalRef ?? null,
    createdAt: doc.createdAt,
  };
}

function formatPartnerKey(doc) {
  return {
    id: String(doc._id),
    name: doc.name,
    keyPrefix: doc.keyPrefix,
    keyLast4: doc.keyLast4,
    createdAt: doc.createdAt,
    revokedAt: doc.revokedAt ?? null,
  };
}

function formatWebhookEndpoint(doc) {
  return {
    id: String(doc._id),
    url: doc.url,
    description: doc.description ?? null,
    events: [...doc.events],
    enabled: Boolean(doc.enabled),
    secretRotatedAt: doc.secretRotatedAt ?? null,
    previousSecretExpiresAt: doc.previousSecretExpiresAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function formatDelivery(doc, { includePayload = false } = {}) {
  const base = {
    id: String(doc._id),
    endpointId: String(doc.endpointId),
    endpointUrl: doc.endpointUrl,
    envelopeId: doc.envelopeId,
    eventType: doc.eventType,
    status: doc.status,
    attemptCount: doc.attemptCount,
    nextAttemptAt: doc.nextAttemptAt ?? null,
    lastHttpStatus: doc.lastHttpStatus ?? null,
    lastError: doc.lastError ?? null,
    lastLatencyMs: doc.lastLatencyMs ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
  if (includePayload && doc.rawBody) {
    try {
      base.payload = JSON.parse(doc.rawBody);
    } catch (_err) {
      base.payload = {};
    }
  }
  return base;
}

function formatInbound(doc) {
  return {
    provider: doc.provider,
    eventId: doc.eventId,
    orgId: String(doc.org),
    type: doc.type,
    receivedAt: doc.receivedAt,
    processed: Boolean(doc.processed),
    payload: doc.payload,
  };
}

function normalizeEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    throw serviceError("events must list at least one supported event", {
      status: 422,
      code: "unprocessable_entity",
      field: "events",
    });
  }
  const normalized = [];
  for (const event of events) {
    if (event === "webhook.test") {
      throw serviceError("webhook.test cannot be subscribed to", {
        status: 422,
        code: "unprocessable_entity",
        field: "events",
      });
    }
    if (typeof event !== "string" || !EVENT_TYPE_SET.has(event)) {
      throw serviceError("events must list supported event names", {
        status: 422,
        code: "unprocessable_entity",
        field: "events",
      });
    }
    if (!normalized.includes(event)) normalized.push(event);
  }
  return normalized;
}

async function loadIntegration(orgId, integrationId) {
  if (!mongoose.isValidObjectId(integrationId)) {
    throw serviceError("Not found", { status: 404, code: "not_found" });
  }
  const doc = await SharedAdminIntegration.findOne({ _id: integrationId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  return doc;
}

async function assertAppInOrg(orgId, appId) {
  if (!mongoose.isValidObjectId(appId)) {
    throw serviceError("Not found", { status: 404, code: "not_found" });
  }
  const app = await Portfolio.findOne({ _id: appId, account: orgId }).select("_id").lean();
  if (!app) throw serviceError("Not found", { status: 404, code: "not_found" });
  return app;
}

function hashRequestBody(body) {
  return crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

async function listIntegrationsPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_READ);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId };
  if (query.provider) filter.provider = cleanString(query.provider);
  if (query.status) filter.status = cleanString(query.status);
  const decoded = decodeCursor(query.cursor);
  if (decoded) {
    filter.$or = [
      { createdAt: { $lt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $lt: decoded.id } },
    ];
  }
  const rows = await SharedAdminIntegration.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(formatIntegration);
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

async function createIntegration(orgId, actor, body = {}, idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_WRITE);
  consumeWriteBudget(orgId);
  assertEncryptionConfigured();

  const provider = cleanString(body.provider);
  if (!PROVIDER_PATTERN.test(provider)) {
    throw serviceError("provider must be a lowercase slug", { status: 422, code: "unprocessable_entity", field: "provider" });
  }
  const apiKey = cleanString(body.apiKey);
  if (!apiKey || apiKey.length > 256) {
    throw serviceError("apiKey is required", { status: 422, code: "unprocessable_entity", field: "apiKey" });
  }
  const externalRef = body.externalRef == null || body.externalRef === "" ? "default" : cleanString(body.externalRef);
  if (externalRef.length > 128) {
    throw serviceError("externalRef is too long", { status: 422, code: "unprocessable_entity", field: "externalRef" });
  }
  const apiSecret = body.apiSecret == null ? "" : cleanString(body.apiSecret);
  if (apiSecret.length > 256) {
    throw serviceError("apiSecret is too long", { status: 422, code: "unprocessable_entity", field: "apiSecret" });
  }

  const requestHash = hashRequestBody({ provider, externalRef, apiKey, apiSecret });
  const key = cleanString(idempotencyKey);
  if (key) {
    const reserved = await reserveIntegrationsIdempotency({
      orgId,
      operation: CREATE_INTEGRATION_OPERATION,
      idempotencyKey: key,
      requestHash,
    });
    if (reserved && reserved.replay) return openCreateIntegrationIdempotencyBody(reserved.replay);
  }

  const inboundWebhookSecret = newInboundWebhookSecret();
  let created;
  try {
    created = await SharedAdminIntegration.create({
      org: orgId,
      provider,
      externalRef,
      status: "connected",
      apiKeySealed: sealSecret(apiKey),
      apiSecretSealed: apiSecret ? sealSecret(apiSecret) : null,
      inboundSecretSealed: sealSecret(inboundWebhookSecret),
      keyLast4: last4(apiKey),
    });
  } catch (err) {
    if (key) await abandonIntegrationsIdempotency(orgId, CREATE_INTEGRATION_OPERATION, key);
    if (err?.code === 11000) {
      throw serviceError("Integration already exists for this provider and externalRef", {
        status: 409,
        code: "conflict",
      });
    }
    throw err;
  }

  const response = {
    integration: formatIntegration(created),
    inboundWebhookSecret,
  };
  if (key) {
    await completeIntegrationsIdempotency(
      orgId,
      CREATE_INTEGRATION_OPERATION,
      key,
      sealCreateIntegrationIdempotencyBody(response)
    );
  }
  setImmediate(() => {
    emitIntegrationEvent(orgId, "integration.connected", {
      integrationId: String(created._id),
      provider: created.provider,
      externalRef: created.externalRef,
      status: created.status,
    }).catch(() => {});
  });
  return response;
}

async function getIntegration(orgId, actor, integrationId) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_READ);
  const doc = await loadIntegration(orgId, integrationId);
  return formatIntegration(doc);
}

async function testIntegration(orgId, actor, integrationId) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_WRITE);
  consumeWriteBudget(orgId);
  await loadIntegration(orgId, integrationId);
  throw serviceError("Connectivity check is not implemented", { status: 501, code: "not_implemented" });
}

async function disconnectIntegration(orgId, actor, integrationId) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_DELETE);
  const doc = await loadIntegration(orgId, integrationId);
  if (doc.status !== "disconnected") {
    doc.status = "disconnected";
    await doc.save();
    setImmediate(() => {
      emitIntegrationEvent(orgId, "integration.disconnected", {
        integrationId: String(doc._id),
        provider: doc.provider,
        externalRef: doc.externalRef,
        status: doc.status,
      }).catch(() => {});
    });
  }
  return formatIntegration(doc);
}

async function rotateIntegration(orgId, actor, integrationId, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_WRITE);
  consumeWriteBudget(orgId);
  assertEncryptionConfigured();
  const doc = await loadIntegration(orgId, integrationId);
  const apiKey = cleanString(body.apiKey);
  if (!apiKey || apiKey.length > 256) {
    throw serviceError("apiKey is required", { status: 422, code: "unprocessable_entity", field: "apiKey" });
  }
  const apiSecret = body.apiSecret == null ? "" : cleanString(body.apiSecret);
  if (apiSecret.length > 256) {
    throw serviceError("apiSecret is too long", { status: 422, code: "unprocessable_entity", field: "apiSecret" });
  }
  const inboundWebhookSecret = newInboundWebhookSecret();
  doc.apiKeySealed = sealSecret(apiKey);
  doc.apiSecretSealed = apiSecret ? sealSecret(apiSecret) : null;
  doc.inboundSecretSealed = sealSecret(inboundWebhookSecret);
  doc.keyLast4 = last4(apiKey);
  doc.status = "connected";
  await doc.save();
  return { keyLast4: doc.keyLast4, inboundWebhookSecret };
}

async function listIntegrationLinksPage(orgId, actor, integrationId, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_READ);
  await loadIntegration(orgId, integrationId);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId, integrationId, active: true };
  const decoded = decodeCursor(query.cursor);
  if (decoded) {
    filter.$or = [
      { createdAt: { $lt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $lt: decoded.id } },
    ];
  }
  const rows = await SharedAdminAppIntegrationLink.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(formatAppLink);
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

async function upsertIntegrationLink(orgId, actor, integrationId, appId, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_WRITE);
  const integration = await loadIntegration(orgId, integrationId);
  if (integration.status !== "connected") {
    throw serviceError("Only connected integrations can be linked", { status: 409, code: "conflict" });
  }
  await assertAppInOrg(orgId, appId);
  let externalRef;
  if (Object.prototype.hasOwnProperty.call(body, "externalRef")) {
    if (body.externalRef === null) externalRef = null;
    else {
      externalRef = cleanString(body.externalRef);
      if (externalRef.length > 128) {
        throw serviceError("externalRef is too long", { status: 422, code: "unprocessable_entity", field: "externalRef" });
      }
    }
  } else {
    const existing = await SharedAdminAppIntegrationLink.findOne({ org: orgId, integrationId, appId });
    externalRef = existing ? existing.externalRef : null;
  }
  const doc = await SharedAdminAppIntegrationLink.findOneAndUpdate(
    { org: orgId, integrationId, appId },
    { $set: { externalRef, active: true } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  setImmediate(() => {
    emitIntegrationEvent(orgId, "app.updated", { appId: String(appId) }, { appId }).catch(() => {});
  });
  return formatAppLink(doc);
}

async function deleteIntegrationLink(orgId, actor, integrationId, appId) {
  await assertOrgPermission(orgId, actor, PERMISSION.INTEGRATIONS_DELETE);
  await loadIntegration(orgId, integrationId);
  await assertAppInOrg(orgId, appId);
  await SharedAdminAppIntegrationLink.updateOne(
    { org: orgId, integrationId, appId },
    { $set: { active: false } }
  );
}

async function listPartnerKeysPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.PARTNER_KEYS_READ);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const includeRevoked = query.includeRevoked !== "false";
  const filter = { org: orgId };
  if (!includeRevoked) filter.revokedAt = null;
  const decoded = decodeCursor(query.cursor);
  if (decoded) {
    filter.$or = [
      { createdAt: { $lt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $lt: decoded.id } },
    ];
  }
  const rows = await SharedAdminPartnerApiKey.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(formatPartnerKey);
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

async function createPartnerKey(orgId, actor, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.PARTNER_KEYS_WRITE);
  consumeWriteBudget(orgId);
  const name = cleanString(body.name);
  if (!name || name.length > 80) {
    throw serviceError("name is required", { status: 422, code: "unprocessable_entity", field: "name" });
  }
  const apiKey = newPartnerApiKey();
  const prefix = apiKey.slice(0, Math.min(16, apiKey.length));
  const doc = await SharedAdminPartnerApiKey.create({
    org: orgId,
    name,
    keyPrefix: prefix,
    keyLast4: last4(apiKey),
    keyHash: hashPartnerKey(apiKey),
  });
  return { key: formatPartnerKey(doc), apiKey };
}

async function getPartnerKey(orgId, actor, keyId) {
  await assertOrgPermission(orgId, actor, PERMISSION.PARTNER_KEYS_READ);
  if (!mongoose.isValidObjectId(keyId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminPartnerApiKey.findOne({ _id: keyId, org: orgId }).lean();
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  return formatPartnerKey(doc);
}

async function revokePartnerKey(orgId, actor, keyId) {
  await assertOrgPermission(orgId, actor, PERMISSION.PARTNER_KEYS_DELETE);
  if (!mongoose.isValidObjectId(keyId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminPartnerApiKey.findOne({ _id: keyId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  if (!doc.revokedAt) {
    doc.revokedAt = new Date();
    await doc.save();
  }
}

async function listWebhookEventTypes(orgId, actor) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_READ);
  return { items: WEBHOOK_EVENT_CATALOG.filter((row) => row.type !== "*") };
}

async function listWebhookEndpointsPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_READ);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId };
  const decoded = decodeCursor(query.cursor);
  if (decoded) {
    filter.$or = [
      { createdAt: { $lt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $lt: decoded.id } },
    ];
  }
  const rows = await SharedAdminWebhookEndpoint.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(formatWebhookEndpoint);
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

async function createWebhookEndpoint(orgId, actor, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_WRITE);
  consumeWriteBudget(orgId);
  assertEncryptionConfigured();
  const endpointCount = await SharedAdminWebhookEndpoint.countDocuments({ org: orgId });
  if (endpointCount >= MAX_WEBHOOK_ENDPOINTS_PER_ORG) {
    throw serviceError("This organization already has the maximum number of webhook endpoints", {
      status: 409,
      code: "too_many_webhook_endpoints",
    });
  }
  let url;
  try {
    url = assertSharedAdminIntegrationWebhookUrl(cleanString(body.url));
  } catch (err) {
  const detail = err?.code === "ssrf_blocked" ? err.message : "url must be an https URL";
    throw serviceError(detail, {
      status: 422,
      code: "unprocessable_entity",
      field: "url",
    });
  }
  const events = normalizeEvents(body.events);
  const description =
    body.description == null || body.description === "" ? null : cleanString(body.description);
  if (description && description.length > 200) {
    throw serviceError("description is too long", { status: 422, code: "unprocessable_entity", field: "description" });
  }
  const enabled = body.enabled !== false;
  const signingSecret = newEndpointSigningSecret();
  const doc = await SharedAdminWebhookEndpoint.create({
    org: orgId,
    url,
    description,
    events,
    enabled,
    secretSealed: sealSecret(signingSecret),
    secretLast4: last4(signingSecret),
  });
  return { endpoint: formatWebhookEndpoint(doc), signingSecret };
}

async function getWebhookEndpoint(orgId, actor, endpointId) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_READ);
  if (!mongoose.isValidObjectId(endpointId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminWebhookEndpoint.findOne({ _id: endpointId, org: orgId }).lean();
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  return formatWebhookEndpoint(doc);
}

async function updateWebhookEndpoint(orgId, actor, endpointId, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_WRITE);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw serviceError("request body must be a JSON object", { status: 400, code: "bad_request" });
  }
  if (Object.keys(body).length === 0) {
    throw serviceError("At least one field is required", { status: 422, code: "unprocessable_entity" });
  }
  const doc = await SharedAdminWebhookEndpoint.findOne({ _id: endpointId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  if (body.url !== undefined) {
    try {
      doc.url = assertSharedAdminIntegrationWebhookUrl(cleanString(body.url));
    } catch (err) {
      throw serviceError(err.message, { status: 422, code: "unprocessable_entity", field: "url" });
    }
  }
  if (body.description !== undefined) {
    doc.description =
      body.description === null || body.description === "" ? null : cleanString(body.description);
    if (doc.description && doc.description.length > 200) {
      throw serviceError("description is too long", { status: 422, code: "unprocessable_entity", field: "description" });
    }
  }
  if (body.events !== undefined) doc.events = normalizeEvents(body.events);
  if (body.enabled !== undefined) doc.enabled = Boolean(body.enabled);
  await doc.save();
  return formatWebhookEndpoint(doc);
}

async function deleteWebhookEndpoint(orgId, actor, endpointId) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_DELETE);
  if (!mongoose.isValidObjectId(endpointId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminWebhookEndpoint.findOne({ _id: endpointId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  const deliveryIds = await SharedAdminWebhookDelivery.find({ org: orgId, endpointId: doc._id })
    .select("_id")
    .lean();
  const ids = deliveryIds.map((row) => row._id);
  if (ids.length) {
    await SharedAdminWebhookDeliveryAttempt.deleteMany({ deliveryId: { $in: ids } });
    await SharedAdminWebhookDelivery.deleteMany({ org: orgId, endpointId: doc._id });
  }
  await doc.deleteOne();
}

async function testWebhookEndpoint(orgId, actor, endpointId) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_WRITE);
  consumeWriteBudget(orgId);
  if (!mongoose.isValidObjectId(endpointId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminWebhookEndpoint.findOne({ _id: endpointId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  if (!doc.enabled) {
    throw serviceError("Webhook endpoint is disabled", { status: 409, code: "endpoint_disabled" });
  }
  try {
    assertSharedAdminIntegrationWebhookUrl(doc.url);
  } catch (err) {
    throw serviceError(err?.message || "url must be an https URL", {
      status: 422,
      code: "unprocessable_entity",
      field: "url",
    });
  }
  const delivery = await queueWebhookTestDelivery(orgId, doc);
  return formatDelivery(delivery);
}

async function rotateWebhookEndpointSecret(orgId, actor, endpointId, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_WRITE);
  consumeWriteBudget(orgId);
  assertEncryptionConfigured();
  if (!mongoose.isValidObjectId(endpointId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminWebhookEndpoint.findOne({ _id: endpointId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  let gracePeriodSeconds = 86_400;
  if (body && body.gracePeriodSeconds !== undefined && body.gracePeriodSeconds !== null) {
    const parsed = Number(body.gracePeriodSeconds);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 604_800) {
      throw serviceError("gracePeriodSeconds must be an integer from 0 to 604800", {
        status: 422,
        code: "unprocessable_entity",
        field: "gracePeriodSeconds",
      });
    }
    gracePeriodSeconds = parsed;
  }
  const now = new Date();
  const signingSecret = newEndpointSigningSecret();
  if (gracePeriodSeconds > 0) {
    doc.previousSecretSealed = doc.secretSealed;
    doc.previousSecretExpiresAt = new Date(now.getTime() + gracePeriodSeconds * 1000);
  } else {
    doc.previousSecretSealed = null;
    doc.previousSecretExpiresAt = null;
  }
  doc.secretSealed = sealSecret(signingSecret);
  doc.secretLast4 = last4(signingSecret);
  doc.secretRotatedAt = now;
  await doc.save();
  return {
    endpoint: formatWebhookEndpoint(doc),
    signingSecret,
    previousSecretExpiresAt: doc.previousSecretExpiresAt ?? null,
  };
}

async function listWebhookDeliveriesPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_READ);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId };
  if (query.endpointId) {
    if (!mongoose.isValidObjectId(query.endpointId)) {
      throw serviceError("Invalid endpointId", { status: 400, code: "bad_request" });
    }
    filter.endpointId = query.endpointId;
  }
  if (query.status) filter.status = cleanString(query.status);
  if (query.eventType) filter.eventType = cleanString(query.eventType);
  const decoded = decodeCursor(query.cursor);
  if (decoded) {
    filter.$or = [
      { createdAt: { $lt: decoded.createdAt } },
      { createdAt: decoded.createdAt, _id: { $lt: decoded.id } },
    ];
  }
  const rows = await SharedAdminWebhookDelivery.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map((row) => formatDelivery(row));
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last._id) : null,
  };
}

async function getWebhookDelivery(orgId, actor, deliveryId) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_READ);
  if (!mongoose.isValidObjectId(deliveryId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminWebhookDelivery.findOne({ _id: deliveryId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  const attemptRows = await SharedAdminWebhookDeliveryAttempt.find({ deliveryId: doc._id })
    .sort({ attemptNumber: 1 })
    .lean();
  const detail = formatDelivery(doc, { includePayload: true });
  if (!detail.payload && doc.envelopeSnapshot) {
    detail.payload = doc.envelopeSnapshot;
  } else if (!detail.payload && doc.envelopeId) {
    const outbox = await SharedAdminIntegrationOutboxEvent.findOne({
      org: orgId,
      envelopeId: doc.envelopeId,
    }).lean();
    if (outbox?.envelope) detail.payload = outbox.envelope;
  }
  detail.attempts = attemptRows.map((row) => formatAttemptRow(row));
  return detail;
}

async function redeliverWebhookDelivery(orgId, actor, deliveryId) {
  await assertOrgPermission(orgId, actor, PERMISSION.WEBHOOKS_WRITE);
  consumeWriteBudget(orgId);
  if (!mongoose.isValidObjectId(deliveryId)) throw serviceError("Not found", { status: 404, code: "not_found" });
  const doc = await SharedAdminWebhookDelivery.findOne({ _id: deliveryId, org: orgId });
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  if (!doc.rawBody) {
    const outbox = await SharedAdminIntegrationOutboxEvent.findOne({
      org: orgId,
      envelopeId: doc.envelopeId,
    });
    if (outbox?.envelope) {
      doc.rawBody = JSON.stringify(outbox.envelope);
    } else if (doc.envelopeSnapshot) {
      doc.rawBody = JSON.stringify(doc.envelopeSnapshot);
    }
  }
  doc.status = "pending";
  doc.nextAttemptAt = new Date();
  doc.lockedUntil = null;
  doc.nextAttemptTrigger = "manual_retry";
  await doc.save();
  setImmediate(() => {
    attemptDelivery(doc).catch(() => {});
  });
  return formatDelivery(doc);
}

async function listInboundEventsPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.EVENTS_READ);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId };
  if (query.provider) filter.provider = cleanString(query.provider);
  if (query.processed === "true") filter.processed = true;
  if (query.processed === "false") filter.processed = false;
  const decoded = decodeCursor(query.cursor);
  if (decoded) {
    filter.$or = [
      { receivedAt: { $lt: decoded.createdAt } },
      { receivedAt: decoded.createdAt, _id: { $lt: decoded.id } },
    ];
  }
  const rows = await SharedAdminInboundIntegrationEvent.find(filter)
    .sort({ receivedAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean();
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const items = pageRows.map(formatInbound);
  const last = pageRows[pageRows.length - 1];
  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.receivedAt, last._id) : null,
  };
}

async function getInboundEvent(orgId, actor, provider, eventId) {
  await assertOrgPermission(orgId, actor, PERMISSION.EVENTS_READ);
  const doc = await SharedAdminInboundIntegrationEvent.findOne({
    org: orgId,
    provider: cleanString(provider),
    eventId: cleanString(eventId),
  }).lean();
  if (!doc) throw serviceError("Not found", { status: 404, code: "not_found" });
  return formatInbound(doc);
}

async function storeInboundEventForOrg(orgId, provider, eventId, envelope, processed = false) {
  const payload = sanitizeInboundEnvelope(envelope);
  try {
    await SharedAdminInboundIntegrationEvent.create({
      org: orgId,
      provider,
      eventId,
      type: payload.type || "unknown",
      processed,
      payload,
      receivedAt: new Date(),
    });
    return true;
  } catch (err) {
    if (err?.code === 11000) return false;
    throw err;
  }
}

module.exports = {
  listIntegrationsPage,
  createIntegration,
  getIntegration,
  testIntegration,
  disconnectIntegration,
  rotateIntegration,
  listIntegrationLinksPage,
  upsertIntegrationLink,
  deleteIntegrationLink,
  listPartnerKeysPage,
  createPartnerKey,
  getPartnerKey,
  revokePartnerKey,
  listWebhookEventTypes,
  listWebhookEndpointsPage,
  createWebhookEndpoint,
  getWebhookEndpoint,
  updateWebhookEndpoint,
  deleteWebhookEndpoint,
  testWebhookEndpoint,
  rotateWebhookEndpointSecret,
  listWebhookDeliveriesPage,
  getWebhookDelivery,
  redeliverWebhookDelivery,
  listInboundEventsPage,
  getInboundEvent,
  storeInboundEventForOrg,
};