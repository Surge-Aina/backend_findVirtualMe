const buckets = new Map();

function writeLimitPerMinute() {
  const raw = process.env.SHARED_ADMIN_INTEGRATIONS_WRITE_RATE_LIMIT;
  if (raw === undefined || raw === "") return 60;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 60;
  return Math.floor(n);
}

function consumeWriteBudget(orgId) {
  const key = String(orgId);
  const limit = writeLimitPerMinute();
  const windowMs = 60_000;
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.startedAt >= windowMs) {
    bucket = { startedAt: now, count: 0 };
    buckets.set(key, bucket);
  }
  if (bucket.count >= limit) {
    const err = new Error("Too many integration write requests");
    err.status = 429;
    err.code = "too_many_requests";
    throw err;
  }
  bucket.count += 1;
}

function resetWriteRateLimitsForTests() {
  buckets.clear();
}

module.exports = {
  consumeWriteBudget,
  resetWriteRateLimitsForTests,
  writeLimitPerMinute,
};