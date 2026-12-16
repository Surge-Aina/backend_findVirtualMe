const SharedAdminCustomer = require("./models/SharedAdminCustomer");
const SharedAdminCustomerIdentityLock = require("./models/SharedAdminCustomerIdentityLock");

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

async function loadCustomerForLock(orgId, customerId, session) {
  const q = SharedAdminCustomer.findOne({ _id: customerId, org: orgId });
  if (session) q.session(session);
  return q.lean();
}

async function claimCustomerIdentityLocks(
  orgId,
  { normalizedEmail, phoneE164 },
  customerId,
  session
) {
  const claims = [];
  if (normalizedEmail) {
    claims.push({ lockKey: emailLockKey(normalizedEmail), matchedField: "email" });
  }
  if (phoneE164) {
    claims.push({ lockKey: phoneLockKey(phoneE164), matchedField: "phone" });
  }
  for (const claim of claims) {
    try {
      await SharedAdminCustomerIdentityLock.create(
        [{ org: orgId, lockKey: claim.lockKey, customerId }],
        { session }
      );
    } catch (err) {
      if (err?.code !== 11000) throw err;
      const q = SharedAdminCustomerIdentityLock.findOne({
        org: orgId,
        lockKey: claim.lockKey,
      });
      if (session) q.session(session);
      const lock = await q.lean();
      if (!lock) throw err;
      const existing = await loadCustomerForLock(orgId, lock.customerId, session);
      if (existing) {
        throw duplicateCustomerError(existing, claim.matchedField);
      }
      const errBusy = new Error("Customer identity is in use");
      errBusy.status = 409;
      errBusy.code = "duplicate_customer";
      errBusy.isDuplicateCustomer = true;
      throw errBusy;
    }
  }
}

module.exports = {
  emailLockKey,
  phoneLockKey,
  claimCustomerIdentityLocks,
};