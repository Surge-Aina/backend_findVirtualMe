const mongoose = require("mongoose");
const SharedAdminCustomer = require("./models/SharedAdminCustomer");
const SharedAdminOrder = require("./models/SharedAdminOrder");
const usersRolesService = require("./usersRoles.service");
const { PERMISSION, permissionsForRole } = require("./permissionsCatalog");
const {
  normalizeCustomerEmail,
  normalizeCustomerPhoneE164,
} = require("./customerIdentity");
const {
  hashRequestBody,
  reserveCustomerCreateIdempotency,
  completeCustomerCreateIdempotency,
  abandonCustomerCreateIdempotency,
} = require("./customerIdempotency");
const { customerHasOrders } = require("./customerOrderLinking");
const { emitCustomerIntegrationEvent } = require("./customerIntegrations");
const { IDENTITY_NORMALIZED_VERSION } = require("./customerIdentityNormalization");
const {
  claimCustomerIdentityLocks,
  releaseCustomerIdentityLocks,
  syncCustomerIdentityLocks,
} = require("./customerIdentityLocks");

const MAX_CUSTOMER_TX_ATTEMPTS = 3;

async function runCustomerTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let lastError;
    for (let attempt = 0; attempt < MAX_CUSTOMER_TX_ATTEMPTS; attempt += 1) {
      try {
        let result;
        await session.withTransaction(
          async () => {
            result = await work(session);
          },
          { maxCommitTimeMS: 15000 }
        );
        return result;
      } catch (err) {
        lastError = err;
        if (err?.isDuplicateCustomer || (err?.status && err.status < 500)) throw err;
        const labels = err?.errorLabels || err?.errorLabelSet;
        const transient =
          (labels && (labels.has?.("TransientTransactionError") || labels.has?.("UnknownTransactionCommitResult"))) ||
          err?.code === 251;
        if (!transient || attempt === MAX_CUSTOMER_TX_ATTEMPTS - 1) throw err;
      }
    }
    throw lastError;
  } finally {
    await session.endSession();
  }
}

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

function cleanString(value) {
  return value == null ? "" : String(value).trim();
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
    const err = new Error("Forbidden");
    err.status = 403;
    throw err;
  }
  return org;
}

function displayName(doc) {
  const combined = [doc.firstName, doc.lastName].map((v) => cleanString(v)).filter(Boolean).join(" ");
  return combined || cleanString(doc.firstName);
}

function nullableContactField(value) {
  const trimmed = cleanString(value);
  return trimmed === "" ? null : trimmed;
}

function archivedAtFor(doc) {
  return doc.status === "archived" ? doc.updatedAt : null;
}

async function loadCustomerOrderStatsMap(orgId, customerIds) {
  const ids = customerIds
    .filter((id) => mongoose.isValidObjectId(id))
    .map((id) => new mongoose.Types.ObjectId(String(id)));
  if (!ids.length) return new Map();
  const rows = await SharedAdminOrder.aggregate([
    {
      $match: {
        org: new mongoose.Types.ObjectId(String(orgId)),
        customerId: { $in: ids },
      },
    },
    {
      $group: {
        _id: "$customerId",
        orderCount: { $sum: 1 },
        lastOrderAt: { $max: "$createdAt" },
      },
    },
  ]);
  return new Map(
    rows.map((row) => [
      String(row._id),
      { orderCount: row.orderCount, lastOrderAt: row.lastOrderAt ?? null },
    ])
  );
}

function formatCustomer(doc, extra = {}, orderStats = null) {
  const stats =
    orderStats ||
    (extra.orderCount != null || extra.lastOrderAt != null
      ? { orderCount: extra.orderCount ?? 0, lastOrderAt: extra.lastOrderAt ?? null }
      : { orderCount: 0, lastOrderAt: null });
  const { orderCount, lastOrderAt, ...restExtra } = extra;
  return {
    id: String(doc._id),
    name: displayName(doc) || null,
    firstName: doc.firstName || "",
    lastName: doc.lastName || "",
    email: nullableContactField(doc.email),
    phone: nullableContactField(doc.phone || doc.phoneE164),
    company: doc.company || "",
    notes: doc.notes || "",
    tags: Array.isArray(doc.tags) ? doc.tags : [],
    orderCount: stats.orderCount ?? 0,
    lastOrderAt: stats.lastOrderAt ?? null,
    archivedAt: archivedAtFor(doc),
    status: doc.status || "active",
    version: doc.version ?? 1,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    ...restExtra,
  };
}

function contactRequiredError() {
  const err = new Error("email or phone is required");
  err.status = 422;
  err.code = "unprocessable_entity";
  return err;
}

function customerArchivedError() {
  const err = new Error("Archived customers cannot be modified");
  err.status = 409;
  err.code = "customer_archived";
  return err;
}

const CANONICAL_FILTER = {
  $or: [{ duplicateOf: null }, { duplicateOf: { $exists: false } }],
};

function duplicateCustomerError(existing, matchedField) {
  const err = new Error("A customer with the same contact already exists");
  err.status = 409;
  err.code = "duplicate_customer";
  err.isDuplicateCustomer = true;
  err.existingCustomerId = String(existing._id);
  err.matchedField = matchedField;
  return err;
}

function mapMongoDuplicateKey(err, fields) {
  if (err?.code !== 11000) return null;
  const keyPattern = err.keyPattern || {};
  if (keyPattern.normalizedEmail) return duplicateCustomerError(fields.existingByEmail, "email");
  if (keyPattern.phoneE164) return duplicateCustomerError(fields.existingByPhone, "phone");
  return null;
}

function parseIdentityFields(body = {}, { partial = false } = {}) {
  if (body.status !== undefined) {
    const err = new Error("Use archive or unarchive to change customer status");
    err.status = 400;
    throw err;
  }
  if (body.firstName !== undefined || body.lastName !== undefined) {
    const err = new Error("Use name instead of firstName or lastName");
    err.status = 400;
    throw err;
  }

  const name = body.name !== undefined ? cleanString(body.name).slice(0, 160) : undefined;
  const company = body.company !== undefined ? cleanString(body.company).slice(0, 120) : undefined;
  const notes = body.notes !== undefined ? cleanString(body.notes).slice(0, 4000) : undefined;

  let email =
    body.email !== undefined
      ? body.email === "" || body.email == null
        ? ""
        : normalizeCustomerEmail(body.email)
      : undefined;
  let phoneE164 =
    body.phone !== undefined
      ? body.phone === "" || body.phone == null
        ? ""
        : normalizeCustomerPhoneE164(body.phone)
      : undefined;
  let phoneDisplay =
    body.phone !== undefined ? cleanString(body.phone).slice(0, 40) : undefined;

  if (!partial) {
    if (email === undefined) email = "";
    if (phoneE164 === undefined) phoneE164 = "";
    if (phoneDisplay === undefined) phoneDisplay = "";
    if (!email && !phoneE164) throw contactRequiredError();
    const trimmedName = name !== undefined ? name : "";
    return {
      firstName: trimmedName.slice(0, 80),
      lastName: trimmedName.length > 80 ? trimmedName.slice(80, 160) : "",
      email,
      normalizedEmail: email,
      phone: phoneDisplay,
      phoneE164,
      company: company ?? "",
      notes: notes ?? "",
      status: "active",
    };
  }

  const out = {};
  if (name !== undefined) {
    out.firstName = name.slice(0, 80);
    out.lastName = name.length > 80 ? name.slice(80, 160) : "";
  }
  if (email !== undefined) {
    out.email = email;
    out.normalizedEmail = email;
  }
  if (phoneDisplay !== undefined) {
    out.phone = phoneDisplay;
    out.phoneE164 = phoneE164;
  }
  if (company !== undefined) out.company = company;
  if (notes !== undefined) out.notes = notes;
  return out;
}

function applyListCursor(filter, anchor) {
  const cursorClause = {
    $or: [
      { createdAt: { $lt: anchor.createdAt } },
      { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
    ],
  };
  if (filter.$and) filter.$and.push(cursorClause);
  else filter.$and = [cursorClause];
}

async function listCustomersPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_READ);
  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId };
  const status = cleanString(query.status).toLowerCase();
  if (status && ["active", "archived"].includes(status)) filter.status = status;
  const after = decodeCursor(query.cursor);
  if (after) {
    const anchor = await SharedAdminCustomer.findOne({ _id: after.id, org: orgId }).lean();
    if (anchor) applyListCursor(filter, { createdAt: anchor.createdAt, _id: anchor._id });
  }
  const rows = await SharedAdminCustomer.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(lim + 1)
    .lean();
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;
  const last = items[items.length - 1];
  const nextCursor =
    hasMore && last ? encodeCursor(last.createdAt, last._id) : null;
  const statsMap = await loadCustomerOrderStatsMap(
    orgId,
    items.map((row) => row._id)
  );
  return {
    items: items.map((row) => formatCustomer(row, {}, statsMap.get(String(row._id)))),
    nextCursor,
  };
}

function buildExactSearchFilter(orgId, q) {
  const raw = cleanString(q);
  if (!raw) {
    const err = new Error("q is required");
    err.status = 400;
    throw err;
  }
  const filter = { org: orgId, ...CANONICAL_FILTER };
  if (raw.includes("@")) {
    filter.normalizedEmail = normalizeCustomerEmail(raw);
    return filter;
  }
  try {
    filter.phoneE164 = normalizeCustomerPhoneE164(raw);
    return filter;
  } catch (_err) {
    const err = new Error("q must be an exact email or phone");
    err.status = 422;
    err.code = "unprocessable_entity";
    throw err;
  }
}

async function searchCustomersPage(orgId, actor, body = {}, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_READ);
  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = buildExactSearchFilter(orgId, body.q);
  const status = cleanString(query.status).toLowerCase();
  if (status && ["active", "archived"].includes(status)) filter.status = status;
  const after = decodeCursor(query.cursor);
  if (after) {
    const anchor = await SharedAdminCustomer.findOne({ _id: after.id, org: orgId }).lean();
    if (anchor) applyListCursor(filter, { createdAt: anchor.createdAt, _id: anchor._id });
  }
  const rows = await SharedAdminCustomer.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(lim + 1)
    .lean();
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;
  const last = items[items.length - 1];
  const nextCursor =
    hasMore && last ? encodeCursor(last.createdAt, last._id) : null;
  const statsMap = await loadCustomerOrderStatsMap(
    orgId,
    items.map((row) => row._id)
  );
  return {
    items: items.map((row) => formatCustomer(row, {}, statsMap.get(String(row._id)))),
    nextCursor,
  };
}

async function loadOrderTotalsByCurrency(orgId, customerId) {
  const rows = await SharedAdminOrder.aggregate([
    {
      $match: {
        org: new mongoose.Types.ObjectId(String(orgId)),
        customerId: new mongoose.Types.ObjectId(String(customerId)),
      },
    },
    {
      $group: {
        _id: "$currency",
        orderCount: { $sum: 1 },
        totalCents: { $sum: "$totalCents" },
      },
    },
    { $sort: { _id: 1 } },
  ]);
  return rows.map((row) => ({
    currency: row._id,
    orderCount: row.orderCount,
    totalCents: row.totalCents,
  }));
}

async function getCustomer(orgId, actor, customerId) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_READ);
  if (!mongoose.isValidObjectId(customerId)) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  const doc = await SharedAdminCustomer.findOne({ _id: customerId, org: orgId }).lean();
  if (!doc) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  const orderTotalsByCurrency = await loadOrderTotalsByCurrency(orgId, customerId);
  const statsMap = await loadCustomerOrderStatsMap(orgId, [customerId]);
  return formatCustomer(doc, { orderTotalsByCurrency }, statsMap.get(String(customerId)));
}

async function findDuplicateExisting(orgId, normalizedEmail, phoneE164) {
  const or = [];
  if (normalizedEmail) {
    or.push({ normalizedEmail });
    or.push({ email: normalizedEmail });
  }
  if (phoneE164) {
    or.push({ phoneE164 });
    or.push({ phone: phoneE164 });
  }
  if (!or.length) return { existingByEmail: null, existingByPhone: null };
  const matches = await SharedAdminCustomer.find({
    org: orgId,
    $or: or,
    ...CANONICAL_FILTER,
  }).lean();
  const existingByEmail = normalizedEmail
    ? matches.find(
        (row) =>
          row.normalizedEmail === normalizedEmail ||
          (row.email && row.email === normalizedEmail)
      )
    : null;
  const existingByPhone = phoneE164
    ? matches.find(
        (row) => row.phoneE164 === phoneE164 || (row.phone && row.phone === phoneE164)
      )
    : null;
  return { existingByEmail, existingByPhone };
}

async function createCustomer(orgId, actor, body, idempotencyKey) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_CREATE);
  const key = cleanString(idempotencyKey);
  if (!key) {
    const err = new Error("Idempotency-Key header is required");
    err.status = 400;
    err.code = "idempotency_key_required";
    throw err;
  }

  const fields = parseIdentityFields(body, { partial: false });
  const scopeKey = String(orgId);
  const requestHash = hashRequestBody(fields);
  const reservation = await reserveCustomerCreateIdempotency({
    orgId,
    idempotencyKey: key,
    scopeKey,
    requestHash,
  });
  if (!reservation.reserved) {
    return reservation.replay;
  }

  const customerId = new mongoose.Types.ObjectId();
  let doc;
  try {
    doc = await runCustomerTransaction(async (session) => {
      const { existingByEmail, existingByPhone } = await findDuplicateExisting(
        orgId,
        fields.normalizedEmail,
        fields.phoneE164
      );
      if (existingByEmail) {
        throw duplicateCustomerError(existingByEmail, "email");
      }
      if (existingByPhone) {
        throw duplicateCustomerError(existingByPhone, "phone");
      }
      await claimCustomerIdentityLocks(
        orgId,
        {
          normalizedEmail: fields.normalizedEmail,
          phoneE164: fields.phoneE164,
        },
        customerId,
        session
      );
      const [created] = await SharedAdminCustomer.create(
        [
          {
            _id: customerId,
            org: orgId,
            ...fields,
            duplicateOf: null,
            identityNormalizedVersion: IDENTITY_NORMALIZED_VERSION,
          },
        ],
        { session }
      );
      return created;
    });
  } catch (err) {
    await abandonCustomerCreateIdempotency(orgId, key);
    if (err?.code === "duplicate_customer" || err?.isDuplicateCustomer) throw err;
    if (err?.code === "service_unavailable") throw err;
    const dup = await findDuplicateExisting(orgId, fields.normalizedEmail, fields.phoneE164);
    const mapped = mapMongoDuplicateKey(err, dup);
    if (mapped) throw mapped;
    if (err?.code === 11000 && dup.existingByEmail) {
      throw duplicateCustomerError(dup.existingByEmail, "email");
    }
    if (err?.code === 11000 && dup.existingByPhone) {
      throw duplicateCustomerError(dup.existingByPhone, "phone");
    }
    throw err;
  }

  try {
    await emitCustomerIntegrationEvent(orgId, "customer.created", {
      customerId: doc._id,
      status: doc.status,
      version: doc.version,
      changed: [],
    });
    const formatted = formatCustomer(doc);
    await completeCustomerCreateIdempotency(orgId, key, formatted);
    return formatted;
  } catch (err) {
    await abandonCustomerCreateIdempotency(orgId, key);
    const dup = await findDuplicateExisting(orgId, fields.normalizedEmail, fields.phoneE164);
    const mapped = mapMongoDuplicateKey(err, dup);
    if (mapped) throw mapped;
    throw err;
  }
}

async function updateCustomer(orgId, actor, customerId, body, ifMatch) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_UPDATE);
  if (!mongoose.isValidObjectId(customerId)) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  const expectedVersion = cleanString(ifMatch);
  if (!expectedVersion) {
    const err = new Error("If-Match header is required");
    err.status = 400;
    err.code = "precondition_required";
    throw err;
  }
  const versionNumber = Number(expectedVersion);
  if (!Number.isInteger(versionNumber) || versionNumber < 1) {
    const err = new Error("If-Match must be the customer version");
    err.status = 400;
    throw err;
  }

  const fields = parseIdentityFields(body, { partial: true });
  if (!Object.keys(fields).length) {
    const err = new Error("No fields to update");
    err.status = 400;
    throw err;
  }

  const current = await SharedAdminCustomer.findOne({ _id: customerId, org: orgId });
  if (!current) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  if (current.status === "archived") {
    throw customerArchivedError();
  }
  if (current.version !== versionNumber) {
    const err = new Error("Customer version does not match");
    err.status = 412;
    err.code = "version_conflict";
    throw err;
  }

  const nextEmail =
    fields.normalizedEmail !== undefined ? fields.normalizedEmail : current.normalizedEmail;
  const nextPhone =
    fields.phoneE164 !== undefined ? fields.phoneE164 : current.phoneE164;
  if (!nextEmail && !nextPhone) {
    throw contactRequiredError();
  }

  const { existingByEmail, existingByPhone } = await findDuplicateExisting(orgId, nextEmail, nextPhone);
  if (existingByEmail && String(existingByEmail._id) !== String(customerId)) {
    throw duplicateCustomerError(existingByEmail, "email");
  }
  if (existingByPhone && String(existingByPhone._id) !== String(customerId)) {
    throw duplicateCustomerError(existingByPhone, "phone");
  }

  let unchanged = true;
  for (const [key, value] of Object.entries(fields)) {
    const prev = current.get(key);
    if (prev !== value) {
      unchanged = false;
      break;
    }
  }
  if (unchanged) {
    return formatCustomer(current);
  }

  const changed = [];
  if (fields.firstName !== undefined || fields.lastName !== undefined) {
    if (displayName({ ...current.toObject(), ...fields }) !== displayName(current)) {
      changed.push("name");
    }
  }
  if (fields.email !== undefined && fields.email !== current.email) changed.push("email");
  if (fields.phone !== undefined && fields.phone !== current.phone) changed.push("phone");

  const beforeSnapshot = current.toObject();

  let updated;
  try {
    updated = await runCustomerTransaction(async (session) => {
      const row = await SharedAdminCustomer.findOne({
        _id: customerId,
        org: orgId,
        version: versionNumber,
      }).session(session);
      if (!row) {
        const err = new Error("Customer version does not match");
        err.status = 412;
        err.code = "version_conflict";
        throw err;
      }
      if (row.status === "archived") {
        throw customerArchivedError();
      }
      const { existingByEmail: dupEmail, existingByPhone: dupPhone } = await findDuplicateExisting(
        orgId,
        nextEmail,
        nextPhone
      );
      if (dupEmail && String(dupEmail._id) !== String(customerId)) {
        throw duplicateCustomerError(dupEmail, "email");
      }
      if (dupPhone && String(dupPhone._id) !== String(customerId)) {
        throw duplicateCustomerError(dupPhone, "phone");
      }
      await syncCustomerIdentityLocks(orgId, customerId, beforeSnapshot, fields, session);
      for (const [key, value] of Object.entries(fields)) {
        row.set(key, value);
      }
      row.version = versionNumber + 1;
      await row.save({ session });
      return row;
    });
  } catch (err) {
    if (err?.isDuplicateCustomer || err?.code === "service_unavailable") throw err;
    const dup = await findDuplicateExisting(orgId, nextEmail, nextPhone);
    const mapped = mapMongoDuplicateKey(err, dup);
    if (mapped) throw mapped;
    throw err;
  }

  if (changed.length) {
    await emitCustomerIntegrationEvent(orgId, "customer.updated", {
      customerId: updated._id,
      status: updated.status,
      version: updated.version,
      changed,
    });
  }
  return formatCustomer(updated);
}

async function archiveCustomer(orgId, actor, customerId) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_UPDATE);
  if (!mongoose.isValidObjectId(customerId)) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  const doc = await SharedAdminCustomer.findOneAndUpdate(
    { _id: customerId, org: orgId, status: "active" },
    { $set: { status: "archived" }, $inc: { version: 1 } },
    { new: true }
  );
  if (!doc) {
    const existing = await SharedAdminCustomer.findOne({ _id: customerId, org: orgId });
    if (!existing) {
      const err = new Error("Customer not found");
      err.status = 404;
      throw err;
    }
    return formatCustomer(existing);
  }
  await emitCustomerIntegrationEvent(orgId, "customer.updated", {
    customerId: doc._id,
    status: doc.status,
    version: doc.version,
    changed: ["status"],
  });
  return formatCustomer(doc);
}

async function unarchiveCustomer(orgId, actor, customerId) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_UPDATE);
  if (!mongoose.isValidObjectId(customerId)) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  const doc = await SharedAdminCustomer.findOneAndUpdate(
    { _id: customerId, org: orgId, status: "archived" },
    { $set: { status: "active" }, $inc: { version: 1 } },
    { new: true }
  );
  if (!doc) {
    const existing = await SharedAdminCustomer.findOne({ _id: customerId, org: orgId });
    if (!existing) {
      const err = new Error("Customer not found");
      err.status = 404;
      throw err;
    }
    return formatCustomer(existing);
  }
  await emitCustomerIntegrationEvent(orgId, "customer.updated", {
    customerId: doc._id,
    status: doc.status,
    version: doc.version,
    changed: ["status"],
  });
  return formatCustomer(doc);
}

async function deleteCustomer(orgId, actor, customerId) {
  const org = await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_DELETE);
  if (org.callerRole !== "account_admin") {
    const err = new Error("Only account administrators can delete customers");
    err.status = 403;
    throw err;
  }
  if (!mongoose.isValidObjectId(customerId)) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  if (await customerHasOrders(orgId, customerId)) {
    const err = new Error("Customer has linked orders");
    err.status = 409;
    err.code = "customer_has_orders";
    throw err;
  }
  const existing = await SharedAdminCustomer.findOne({ _id: customerId, org: orgId });
  if (!existing) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  try {
    await runCustomerTransaction(async (session) => {
      const row = await SharedAdminCustomer.findOne({ _id: customerId, org: orgId }).session(session);
      if (!row) {
        const err = new Error("Customer not found");
        err.status = 404;
        throw err;
      }
      await releaseCustomerIdentityLocks(orgId, row, session);
      const result = await SharedAdminCustomer.deleteOne({ _id: customerId, org: orgId }, { session });
      if (!result.deletedCount) {
        const err = new Error("Customer not found");
        err.status = 404;
        throw err;
      }
    });
  } catch (err) {
    if (err?.status === 404) throw err;
    if (err?.code === "service_unavailable") throw err;
    throw err;
  }
}

module.exports = {
  listCustomersPage,
  searchCustomersPage,
  getCustomer,
  createCustomer,
  updateCustomer,
  archiveCustomer,
  unarchiveCustomer,
  deleteCustomer,
};