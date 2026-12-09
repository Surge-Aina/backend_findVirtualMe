const mongoose = require("mongoose");
const SharedAdminCustomer = require("./models/SharedAdminCustomer");
const usersRolesService = require("./usersRoles.service");
const { PERMISSION, permissionsForRole } = require("./permissionsCatalog");

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function encodeCursor(id) {
  return Buffer.from(String(id), "utf8").toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor || typeof cursor !== "string") return null;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    return mongoose.isValidObjectId(raw) ? raw : null;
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

function formatCustomer(doc) {
  return {
    id: String(doc._id),
    firstName: doc.firstName,
    lastName: doc.lastName || "",
    email: doc.email || "",
    phone: doc.phone || "",
    company: doc.company || "",
    notes: doc.notes || "",
    status: doc.status || "active",
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function normalizeCustomerBody(body = {}) {
  const firstName = cleanString(body.firstName);
  if (!firstName) {
    const err = new Error("firstName is required");
    err.status = 400;
    throw err;
  }
  const status = cleanString(body.status).toLowerCase();
  if (status && !["active", "archived"].includes(status)) {
    const err = new Error("status must be active or archived");
    err.status = 400;
    throw err;
  }
  return {
    firstName: firstName.slice(0, 80),
    lastName: cleanString(body.lastName).slice(0, 80),
    email: cleanString(body.email).toLowerCase().slice(0, 320),
    phone: cleanString(body.phone).slice(0, 40),
    company: cleanString(body.company).slice(0, 120),
    notes: cleanString(body.notes).slice(0, 4000),
    status: status || "active",
  };
}

function buildSearchFilter(orgId, search) {
  const filter = { org: orgId };
  const q = cleanString(search);
  if (!q) return filter;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (!tokens.length) return filter;
  filter.$and = tokens.map((token) => ({
    $or: [
      { firstName: new RegExp(escapeRegex(token), "i") },
      { lastName: new RegExp(escapeRegex(token), "i") },
      { email: new RegExp(escapeRegex(token), "i") },
      { company: new RegExp(escapeRegex(token), "i") },
      { phone: new RegExp(escapeRegex(token), "i") },
    ],
  }));
  return filter;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function listCustomersPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_READ);
  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = { org: orgId };
  const status = cleanString(query.status).toLowerCase();
  if (status && ["active", "archived"].includes(status)) filter.status = status;
  const afterId = decodeCursor(query.cursor);
  if (afterId) {
    const anchor = await SharedAdminCustomer.findOne({ _id: afterId, org: orgId }).lean();
    if (anchor) {
      const cursorClause = {
        $or: [
          { updatedAt: { $lt: anchor.updatedAt } },
          { updatedAt: anchor.updatedAt, _id: { $lt: anchor._id } },
        ],
      };
      if (filter.$and) filter.$and.push(cursorClause);
      else filter.$and = [cursorClause];
    }
  }
  const rows = await SharedAdminCustomer.find(filter)
    .sort({ updatedAt: -1, _id: -1 })
    .limit(lim + 1)
    .lean();
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;
  const nextCursor =
    hasMore && items.length ? encodeCursor(items[items.length - 1]._id) : null;
  return { items: items.map(formatCustomer), nextCursor };
}

async function searchCustomersPage(orgId, actor, body = {}, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_READ);
  const q = cleanString(body.q);
  if (!q) {
    const err = new Error("q is required");
    err.status = 400;
    throw err;
  }
  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const filter = buildSearchFilter(orgId, q);
  const status = cleanString(query.status).toLowerCase();
  if (status && ["active", "archived"].includes(status)) filter.status = status;
  const afterId = decodeCursor(query.cursor);
  if (afterId) {
    const anchor = await SharedAdminCustomer.findOne({ _id: afterId, org: orgId }).lean();
    if (anchor) {
      const cursorClause = {
        $or: [
          { updatedAt: { $lt: anchor.updatedAt } },
          { updatedAt: anchor.updatedAt, _id: { $lt: anchor._id } },
        ],
      };
      if (filter.$and) filter.$and.push(cursorClause);
      else filter.$and = [cursorClause];
    }
  }
  const rows = await SharedAdminCustomer.find(filter)
    .sort({ updatedAt: -1, _id: -1 })
    .limit(lim + 1)
    .lean();
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;
  const nextCursor =
    hasMore && items.length ? encodeCursor(items[items.length - 1]._id) : null;
  return { items: items.map(formatCustomer), nextCursor };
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
  return formatCustomer(doc);
}

async function createCustomer(orgId, actor, body) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_CREATE);
  const fields = normalizeCustomerBody(body);
  const doc = await SharedAdminCustomer.create({ org: orgId, ...fields });
  return formatCustomer(doc);
}

async function updateCustomer(orgId, actor, customerId, body) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_UPDATE);
  if (!mongoose.isValidObjectId(customerId)) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  const fields = normalizeCustomerBody(body);
  const doc = await SharedAdminCustomer.findOneAndUpdate(
    { _id: customerId, org: orgId },
    { $set: fields },
    { new: true }
  ).lean();
  if (!doc) {
    const err = new Error("Customer not found");
    err.status = 404;
    throw err;
  }
  return formatCustomer(doc);
}

async function deleteCustomer(orgId, actor, customerId) {
  await assertOrgPermission(orgId, actor, PERMISSION.CUSTOMERS_DELETE);
  if (!mongoose.isValidObjectId(customerId)) {
    const err = new Error("Customer not found");
    err.status = 404;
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