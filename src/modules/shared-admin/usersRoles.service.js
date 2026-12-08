const mongoose = require("mongoose");
const Account = require("../account-teams/models/Account");
const accountsService = require("../account-teams/accounts.service");
const { ASSIGNABLE_ROLES, BUILTIN_ROLES } = require("./rolesCatalog");
const { permissionsForRole } = require("./permissionsCatalog");

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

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

function paginateMembers(rows, { cursor, limit }) {
  const lim = Math.min(Math.max(Number(limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const afterId = decodeCursor(cursor);
  let start = 0;
  if (afterId) {
    const idx = rows.findIndex((row) => String(row.id) === String(afterId));
    start = idx >= 0 ? idx + 1 : 0;
  }
  const slice = rows.slice(start, start + lim);
  const nextCursor =
    start + lim < rows.length && slice.length
      ? encodeCursor(slice[slice.length - 1].id)
      : null;
  return { items: slice, nextCursor };
}

async function getOrg(orgId, actor) {
  if (!mongoose.isValidObjectId(orgId)) {
    const err = new Error("Organization not found");
    err.status = 404;
    throw err;
  }
  const account = await Account.findById(orgId).lean();
  if (!account) {
    const err = new Error("Organization not found");
    err.status = 404;
    throw err;
  }
  const access = await accountsService.requireOrgReadAccess(orgId, actor);
  return {
    id: String(account._id),
    name: account.name || "Workspace",
    callerRole: access.role === "super_admin" ? "super_admin" : access.role,
  };
}

async function listMembersPage(orgId, actor, query = {}) {
  if (!mongoose.isValidObjectId(orgId)) {
    const err = new Error("Organization not found");
    err.status = 404;
    throw err;
  }
  const account = await Account.findById(orgId).select("_id").lean();
  if (!account) {
    const err = new Error("Organization not found");
    err.status = 404;
    throw err;
  }
  const rows = await accountsService.listMembersForOrgReader(orgId, actor);
  return paginateMembers(rows.map(formatMember), query);
}

async function createMember(orgId, actor, body) {
  if (!ASSIGNABLE_ROLES.has(body?.role)) {
    const err = new Error("Invalid role");
    err.status = 400;
    throw err;
  }
  const member = await accountsService.addMemberByEmail(orgId, actor, {
    email: body.email,
    role: body.role,
  });
  return formatMember(member);
}

async function updateMember(orgId, actor, memberId, body) {
  if (!ASSIGNABLE_ROLES.has(body?.role)) {
    const err = new Error("Invalid role");
    err.status = 400;
    throw err;
  }
  const member = await accountsService.updateMemberRole(orgId, actor, memberId, body.role);
  return formatMember(member);
}

async function deleteMember(orgId, actor, memberId) {
  await accountsService.removeMember(orgId, actor, memberId);
}

function listRoles() {
  return { items: BUILTIN_ROLES };
}

async function getMyPermissions(orgId, actor) {
  const org = await getOrg(orgId, actor);
  const role = org.callerRole;
  return { items: permissionsForRole(role) };
}

function formatMember(row) {
  return {
    id: String(row.id),
    userId: row.userId,
    name: row.name,
    role: row.role,
    status: row.status,
    ...(row.email ? { email: row.email } : {}),
    ...(row.createdAt ? { createdAt: row.createdAt } : {}),
    ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
  };
}

module.exports = {
  getOrg,
  listMembersPage,
  createMember,
  updateMember,
  deleteMember,
  listRoles,
  getMyPermissions,
  encodeCursor,
  decodeCursor,
};