const crypto = require("crypto");

const TIMESTAMP_TOLERANCE_SECONDS = 300;
const BACKOFF_MS = Object.freeze([5_000, 30_000, 120_000, 600_000, 3_600_000]);
const MAX_ATTEMPTS = 8;

function signAdminPayload(secret, timestamp, rawBody) {
  const signed = `${timestamp}.${rawBody}`;
  return crypto.createHmac("sha256", secret).update(signed, "utf8").digest("hex");
}

/** `Admin-Signature: t=<unix>,v1=<hex>` or dual `v1=` during secret rotation (new first). */
function adminSignatureHeader(secretOrSecrets, timestamp, rawBody) {
  const secrets = Array.isArray(secretOrSecrets) ? secretOrSecrets : [secretOrSecrets];
  const parts = [`t=${timestamp}`];
  for (const secret of secrets) {
    parts.push(`v1=${signAdminPayload(secret, timestamp, rawBody)}`);
  }
  return parts.join(",");
}

function verifyAdminSignature({
  secret,
  timestamp,
  rawBody,
  signatureHeaderValue,
  nowSeconds,
}) {
  if (typeof secret !== "string" || secret.length === 0) return false;
  if (typeof rawBody !== "string") return false;
  if (typeof signatureHeaderValue !== "string" || !signatureHeaderValue.trim()) return false;

  const parts = Object.fromEntries(
    signatureHeaderValue.split(",").map((piece) => {
      const idx = piece.indexOf("=");
      if (idx === -1) return [piece.trim(), ""];
      return [piece.slice(0, idx).trim(), piece.slice(idx + 1).trim()];
    })
  );
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !/^\d+$/.test(t)) return false;
  if (!v1 || !/^[0-9a-f]+$/i.test(v1)) return false;

  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(t)) > TIMESTAMP_TOLERANCE_SECONDS) return false;

  const expected = signAdminPayload(secret, t, rawBody);
  const expectedBuf = Buffer.from(expected, "utf8");
  const receivedBuf = Buffer.from(v1, "utf8");
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

function nextBackoffMs(attemptsAfterFailure) {
  if (attemptsAfterFailure >= MAX_ATTEMPTS) return null;
  return BACKOFF_MS[Math.min(attemptsAfterFailure, BACKOFF_MS.length - 1)] ?? null;
}

function newEnvelopeId() {
  return `evt_${crypto.randomBytes(12).toString("base64url")}`;
}

module.exports = {
  TIMESTAMP_TOLERANCE_SECONDS,
  BACKOFF_MS,
  MAX_ATTEMPTS,
  signAdminPayload,
  adminSignatureHeader,
  verifyAdminSignature,
  nextBackoffMs,
  newEnvelopeId,
};