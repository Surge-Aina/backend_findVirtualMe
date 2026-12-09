const mongoose = require("mongoose");
const Account = require("../account-teams/models/Account");
const accountsService = require("../account-teams/accounts.service");
const { ASSIGNABLE_ROLES, BUILTIN_ROLES } = require("./rolesCatalog");
const { PERMISSION, permissionsForRole } = require("./permissionsCatalog");
const { isSuperAdminUser, logSuperAdminAction } = require("../account-teams/superAdmin.service");

const DEFAULT_LIMIT = 25;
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

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

async function assertOrgPermission(orgId, actor, permission) {
  const org = await getOrg(orgId, actor);
  const allowed = permissionsForRole(org.callerRole);
  if (!allowed.includes(permission)) {
    const err = new Error("Forbidden");
    err.status = 403;
    throw err;
  }
  return org;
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
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_INVITE);
  const created = await accountsService.addMemberByEmail(orgId, actor, {
    email: body.email,
    role: body.role,
  });
  return formatMember(created.member ?? created);
}

async function updateMember(orgId, actor, memberId, body) {
  if (!ASSIGNABLE_ROLES.has(body?.role)) {
    const err = new Error("Invalid role");
    err.status = 400;
    throw err;
  }
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_UPDATE_ROLE);
  const member = await accountsService.updateMemberRole(orgId, actor, memberId, body.role);
  return formatMember(member);
}

async function deleteMember(orgId, actor, memberId) {
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_REMOVE);
  await accountsService.removeMember(orgId, actor, memberId);
}

function listRoles() {
  return { items: BUILTIN_ROLES };
}

async function getMyPermissions(orgId, actor) {
  const org = await getOrg(orgId, actor);
  const role = org.callerRole;
  return { permissions: permissionsForRole(role) };
}

async function updateOrg(orgId, actor, body = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.ORG_UPDATE);
  const name = cleanString(body.name);
  if (!name) {
    const err = new Error("name is required");
    err.status = 400;
    throw err;
  }
  if (isSuperAdminUser(actor)) {
    logSuperAdminAction(actor._id, "update_org", { orgId, name });
  }
  const account = await Account.findByIdAndUpdate(orgId, { $set: { name } }, { new: true }).lean();
  if (!account) {
    const err = new Error("Organization not found");
    err.status = 404;
    throw err;
  }
  const org = await getOrg(orgId, actor);
  return { id: org.id, name: account.name || "Workspace", callerRole: org.callerRole };
}

function inviteApiNotImplemented() {
  const err = new Error("Invite endpoints are not implemented on this adapter");
  err.status = 501;
  throw err;
}

async function listInvites(orgId, actor) {
  await assertOrgPermission(orgId, actor, PERMISSION.INVITES_READ);
  inviteApiNotImplemented();
}

async function createInvite(orgId, actor) {
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_INVITE);
  inviteApiNotImplemented();
}

async function revokeInvite(orgId, actor) {
  await assertOrgPermission(orgId, actor, PERMISSION.INVITES_REVOKE);
  inviteApiNotImplemented();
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
  updateOrg,
  listInvites,
  createInvite,
  revokeInvite,
  encodeCursor,
  decodeCursor,
};