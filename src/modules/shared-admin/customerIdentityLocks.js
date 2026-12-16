const SharedAdminCustomer = require("./models/SharedAdminCustomer");
const SharedAdminCustomerIdentityLock = require("./models/SharedAdminCustomerIdentityLock");

const MAX_LOCK_CLAIM_ATTEMPTS = 5;

function emailLockKey(normalizedEmail) {
  return `email:${normalizedEmail}`;
}

function phoneLockKey(phoneE164) {
  return `phone:${phoneE164}`;
}

function duplicateCustomerError(existing, matchedField) {
  const err = new Error("A customer with the same contact already exists");
  err.status = 409;
  err.code = "duplicate_customer";
  err.isDuplicateCustomer = true;
  err.existingCustomerId = String(existing._id);
  err.matchedField = matchedField;
  return err;
}

function identityLockContentionError() {
  const err = new Error("Customer identity is temporarily busy");
  err.status = 503;
  err.code = "service_unavailable";
  return err;
}

async function loadCustomerForLock(orgId, customerId, session) {
  const q = SharedAdminCustomer.findOne({ _id: customerId, org: orgId });
  if (session) q.session(session);
  return q.lean();
}

function customerHoldsLockKey(customer, lockKey) {
  if (!customer) return false;
  if (lockKey.startsWith("email:")) {
    const email = lockKey.slice("email:".length);
    return Boolean(customer.normalizedEmail && customer.normalizedEmail === email);
  }
  if (lockKey.startsWith("phone:")) {
    const phone = lockKey.slice("phone:".length);
    return Boolean(customer.phoneE164 && customer.phoneE164 === phone);
  }
  return false;
}

async function findIdentityLockWithOwner(orgId, lockKey, session) {
  const lockQ = SharedAdminCustomerIdentityLock.findOne({ org: orgId, lockKey });
  if (session) lockQ.session(session);
  const lock = await lockQ.lean();
  if (!lock) return { lock: null, owner: null };
  const owner = await loadCustomerForLock(orgId, lock.customerId, session);
  return { lock, owner };
}

/**
 * Remove a stale lock outside any order transaction. Deleting stale rows inside an
 * active transaction aborts with Mongo 251 and can spin retries indefinitely.
 */
async function reclaimStaleIdentityLock(orgId, lockKey) {
  const { lock, owner } = await findIdentityLockWithOwner(orgId, lockKey, null);
  if (!lock) return false;
  if (owner && customerHoldsLockKey(owner, lockKey)) return false;
  const del = await SharedAdminCustomerIdentityLock.findOneAndDelete({
    _id: lock._id,
    org: orgId,
    lockKey,
    customerId: lock.customerId,
  });
  return Boolean(del);
}

async function claimOneCustomerIdentityLock(orgId, lockKey, matchedField, customerId, session) {
  for (let attempt = 0; attempt < MAX_LOCK_CLAIM_ATTEMPTS; attempt += 1) {
    await reclaimStaleIdentityLock(orgId, lockKey);

    const owned = await SharedAdminCustomerIdentityLock.findOne({
      org: orgId,
      lockKey,
      customerId,
    })
      .session(session)
      .lean();
    if (owned) return;

    const { lock: preLock, owner: preOwner } = await findIdentityLockWithOwner(
      orgId,
      lockKey,
      session
    );
    if (preLock && String(preLock.customerId) !== String(customerId)) {
      if (preOwner && customerHoldsLockKey(preOwner, lockKey)) {
        throw duplicateCustomerError(preOwner, matchedField);
      }
    }

    try {
      await SharedAdminCustomerIdentityLock.create(
        [{ org: orgId, lockKey, customerId }],
        { session }
      );
      return;
    } catch (err) {
      if (err?.code !== 11000) throw err;
      const { lock, owner } = await findIdentityLockWithOwner(orgId, lockKey, session);
      if (!lock) continue;
      if (String(lock.customerId) === String(customerId)) return;
      if (owner && customerHoldsLockKey(owner, lockKey)) {
        throw duplicateCustomerError(owner, matchedField);
      }
      if (!owner && String(lock.customerId) !== String(customerId)) {
        continue;
      }
    }
  }
  throw identityLockContentionError();
}

async function claimCustomerIdentityLocks(
  orgId,
  { normalizedEmail, phoneE164 },
  customerId,
  session
) {
  if (normalizedEmail) {
    await claimOneCustomerIdentityLock(
      orgId,
      emailLockKey(normalizedEmail),
      "email",
      customerId,
      session
    );
  }
  if (phoneE164) {
    await claimOneCustomerIdentityLock(
      orgId,
      phoneLockKey(phoneE164),
      "phone",
      customerId,
      session
    );
  }
}

async function releaseCustomerIdentityLocks(orgId, customer, session) {
  if (!customer) return;
  const lockKeys = [];
  if (customer.normalizedEmail) lockKeys.push(emailLockKey(customer.normalizedEmail));
  if (customer.phoneE164) lockKeys.push(phoneLockKey(customer.phoneE164));
  if (!lockKeys.length) return;
  await SharedAdminCustomerIdentityLock.deleteMany(
    {
      org: orgId,
      customerId: customer._id,
      lockKey: { $in: lockKeys },
    },
    { session }
  );
}

function listIdentityClaims(customer) {
  const claims = [];
  if (customer?.normalizedEmail) {
    claims.push({
      lockKey: emailLockKey(customer.normalizedEmail),
      matchedField: "email",
    });
  }
  if (customer?.phoneE164) {
    claims.push({
      lockKey: phoneLockKey(customer.phoneE164),
      matchedField: "phone",
    });
  }
  return claims;
}

async function syncCustomerIdentityLocks(orgId, customerId, beforeDoc, afterFields, session) {
  const beforeClaims = listIdentityClaims(beforeDoc);
  const afterClaims = listIdentityClaims({
    normalizedEmail:
      afterFields.normalizedEmail !== undefined
        ? afterFields.normalizedEmail
        : beforeDoc.normalizedEmail,
    phoneE164:
      afterFields.phoneE164 !== undefined ? afterFields.phoneE164 : beforeDoc.phoneE164,
  });

  const afterKeys = new Set(afterClaims.map((c) => c.lockKey));
  for (const claim of afterClaims) {
    await claimOneCustomerIdentityLock(
      orgId,
      claim.lockKey,
      claim.matchedField,
      customerId,
      session
    );
  }
  for (const claim of beforeClaims) {
    if (afterKeys.has(claim.lockKey)) continue;
    await SharedAdminCustomerIdentityLock.deleteMany(
      { org: orgId, customerId, lockKey: claim.lockKey },
      { session }
    );
  }
}

module.exports = {
  emailLockKey,
  phoneLockKey,
  duplicateCustomerError,
  claimCustomerIdentityLocks,
  releaseCustomerIdentityLocks,
  syncCustomerIdentityLocks,
  reclaimStaleIdentityLock,
  MAX_LOCK_CLAIM_ATTEMPTS,
};