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
const { linkOrdersToCustomer, customerHasOrders } = require("./customerOrderLinking");
const { emitCustomerIntegrationEvent } = require("./customerIntegrations");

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

function formatCustomer(doc, extra = {}) {
  return {
    id: String(doc._id),
    firstName: doc.firstName,
    lastName: doc.lastName || "",
    email: doc.email || "",
    phone: doc.phone || "",
    company: doc.company || "",
    notes: doc.notes || "",
    status: doc.status || "active",
    version: doc.version ?? 1,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    ...extra,
  };
}

function duplicateCustomerError(existing, matchedField) {
  const err = new Error("A customer with the same contact already exists");
  err.status = 409;
  err.code = "duplicate_customer";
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
  const firstName = body.firstName !== undefined ? cleanString(body.firstName) : undefined;
  const lastName = body.lastName !== undefined ? cleanString(body.lastName).slice(0, 80) : undefined;
  const company = body.company !== undefined ? cleanString(body.company).slice(0, 120) : undefined;
  const notes = body.notes !== undefined ? cleanString(body.notes).slice(0, 4000) : undefined;
  const statusRaw = body.status !== undefined ? cleanString(body.status).toLowerCase() : undefined;
  if (statusRaw && !["active", "archived"].includes(statusRaw)) {
    const err = new Error("status must be active or archived");
    err.status = 400;
    throw err;
  }

  let email = body.email !== undefined ? normalizeCustomerEmail(body.email) : undefined;
  let phoneE164 = body.phone !== undefined ? normalizeCustomerPhoneE164(body.phone) : undefined;
  let phoneDisplay =
    body.phone !== undefined ? cleanString(body.phone).slice(0, 40) : undefined;

  if (!partial) {
    if (email === undefined) email = "";
    if (phoneE164 === undefined) phoneE164 = "";
    if (phoneDisplay === undefined) phoneDisplay = "";
    if (!email && !phoneE164) {
      const err = new Error("email or phone is required");
      err.status = 400;
      throw err;
    }
    const name = firstName !== undefined ? firstName : "";
    if (!name) {
      const err = new Error("firstName is required");
      err.status = 400;
      throw err;
    }
    return {
      firstName: name.slice(0, 80),
      lastName: lastName ?? "",
      email,
      normalizedEmail: email,
      phone: phoneDisplay,
      phoneE164,
      company: company ?? "",
      notes: notes ?? "",
      status: statusRaw || "active",
    };
  }

  const out = {};
  if (firstName !== undefined) out.firstName = firstName.slice(0, 80);
  if (lastName !== undefined) out.lastName = lastName;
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
  if (statusRaw) out.status = statusRaw;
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
  return { items: items.map((row) => formatCustomer(row)), nextCursor };
}

async function searchCustomersPage(orgId, actor, body = {}, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_READ);
  const emailRaw = cleanString(body.email);
  const phoneRaw = cleanString(body.phone);
  if ((emailRaw && phoneRaw) || (!emailRaw && !phoneRaw)) {
    const err = new Error("Provide exactly one of email or phone");
    err.status = 400;
    throw err;
  }
  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId };
  if (emailRaw) filter.normalizedEmail = normalizeCustomerEmail(emailRaw);
  else filter.phoneE164 = normalizeCustomerPhoneE164(phoneRaw);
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
  return { items: items.map((row) => formatCustomer(row)), nextCursor };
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
  return formatCustomer(doc, { orderTotalsByCurrency });
}

async function findDuplicateExisting(orgId, normalizedEmail, phoneE164) {
  const or = [];
  if (normalizedEmail) or.push({ normalizedEmail });
  if (phoneE164) or.push({ phoneE164 });
  if (!or.length) return { existingByEmail: null, existingByPhone: null };
  const matches = await SharedAdminCustomer.find({ org: orgId, $or: or }).lean();
  const existingByEmail = normalizedEmail
    ? matches.find((row) => row.normalizedEmail === normalizedEmail)
    : null;
  const existingByPhone = phoneE164
    ? matches.find((row) => row.phoneE164 === phoneE164)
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

  const { existingByEmail, existingByPhone } = await findDuplicateExisting(
    orgId,
    fields.normalizedEmail,
    fields.phoneE164
  );
  if (existingByEmail) {
    await abandonCustomerCreateIdempotency(orgId, key);
    throw duplicateCustomerError(existingByEmail, "email");
  }
  if (existingByPhone) {
    await abandonCustomerCreateIdempotency(orgId, key);
    throw duplicateCustomerError(existingByPhone, "phone");
  }

  try {
    const doc = await SharedAdminCustomer.create({ org: orgId, ...fields });
    await linkOrdersToCustomer(orgId, doc);
    await emitCustomerIntegrationEvent(orgId, "customer.created", {
      customerId: doc._id,
      status: doc.status,
      version: doc.version,
      changedFields: [],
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
    const err = new Error("email or phone is required");
    err.status = 400;
    throw err;
  }

  const { existingByEmail, existingByPhone } = await findDuplicateExisting(orgId, nextEmail, nextPhone);
  if (existingByEmail && String(existingByEmail._id) !== String(customerId)) {
    throw duplicateCustomerError(existingByEmail, "email");
  }
  if (existingByPhone && String(existingByPhone._id) !== String(customerId)) {
    throw duplicateCustomerError(existingByPhone, "phone");
  }

  const changedFields = Object.keys(fields).filter((key) => {
    if (key === "normalizedEmail") return fields.normalizedEmail !== current.normalizedEmail;
    if (key === "phoneE164") return fields.phoneE164 !== current.phoneE164;
    return fields[key] !== current.get(key);
  });

  for (const [key, value] of Object.entries(fields)) {
    current.set(key, value);
  }
  current.version = versionNumber + 1;

  try {
    await current.save();
  } catch (err) {
    const dup = await findDuplicateExisting(orgId, nextEmail, nextPhone);
    const mapped = mapMongoDuplicateKey(err, dup);
    if (mapped) throw mapped;
    throw err;
  }

  await linkOrdersToCustomer(orgId, current);
  await emitCustomerIntegrationEvent(orgId, "customer.updated", {
    customerId: current._id,
    status: current.status,
    version: current.version,
    changedFields,
  });
  return formatCustomer(current);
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
  const result = await SharedAdminCustomer.deleteOne({ _id: customerId, org: orgId });
  if (!result.deletedCount) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
}

module.exports = {
  listCustomersPage,
  searchCustomersPage,
  getCustomer,
  createCustomer,
  updateCustomer,
  deleteCustomer,
};