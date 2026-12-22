const crypto = require("crypto");
const { encryptSecret, decryptSecret } = require("../../public-api/secretBox");

function credentialStorageError(err) {
  if (err && err.code === "credential_storage_unconfigured") {
    const e = new Error(
      "Credential encryption is not configured; secret-writing operations are unavailable"
    );
    e.status = 503;
    e.code = "credential_storage_unconfigured";
    return e;
  }
  const e = new Error("Credential encryption failed");
  e.status = 503;
  e.code = "service_unavailable";
  return e;
}

function assertEncryptionConfigured() {
  try {
    encryptSecret(`probe_${crypto.randomBytes(4).toString("hex")}`);
  } catch (err) {
    throw credentialStorageError(err);
  }
}

function sealSecret(plaintext) {
  try {
    return encryptSecret(plaintext);
  } catch (err) {
    throw credentialStorageError(err);
  }
}

function openSecret(sealed) {
  try {
    return decryptSecret(sealed);
  } catch (err) {
    throw credentialStorageError(err);
  }
}

function newInboundWebhookSecret() {
  return `iwsec_${crypto.randomBytes(24).toString("base64url")}`;
}

function newEndpointSigningSecret() {
  return `whsec_${crypto.randomBytes(24).toString("base64url")}`;
}

function newPartnerApiKey() {
  const body = crypto.randomBytes(24).toString("base64url");
  return `fvm_live_${body}`;
}

function hashPartnerKey(apiKey) {
  return crypto.createHash("sha256").update(apiKey, "utf8").digest("hex");
}

function last4(value) {
  const s = String(value || "");
  return s.length <= 4 ? s : s.slice(-4);
}

module.exports = {
  assertEncryptionConfigured,
  sealSecret,
  openSecret,
  newInboundWebhookSecret,
  newEndpointSigningSecret,
  newPartnerApiKey,
  hashPartnerKey,
  last4,
};