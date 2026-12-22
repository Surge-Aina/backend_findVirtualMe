const mongoose = require("mongoose");
const Account = require("../account-teams/models/Account");
const AccountMembership = require("../account-teams/models/AccountMembership");
const User = require("../../shared/models/User");
const accountsService = require("../account-teams/accounts.service");
const { acceptInviteWithToken } = require("../account-teams/accountInvite.service");
const SharedAdminOrgInvite = require("./models/SharedAdminOrgInvite");
const {
  mintInviteForOrgInvite,
  acceptSharedAdminOrgInvite,
  revokePendingInviteById,
  countPendingInvites,
  findPendingInviteByContact,
  listMergedPendingInvites,
  updatePendingInviteRole,
  regeneratePendingInviteById,
} = require("./sharedAdminInvite.service");
const { hashInviteToken } = require("../account-teams/accountInvite.service");
const { ASSIGNABLE_ROLES, BUILTIN_ROLES } = require("./rolesCatalog");
const { PERMISSION, permissionsForRole } = require("./permissionsCatalog");
const { isSuperAdminUser, logSuperAdminAction } = require("../account-teams/superAdmin.service");
const { maskEmail, maskPhone } = require("./usersRolesMasking");
const { appendMemberAudit, formatAuditEntry } = require("./usersRolesAudit");
const SharedAdminMemberAuditEvent = require("./models/SharedAdminMemberAuditEvent");
const {
  hashRequestBody,
  reserveInviteCreateIdempotency,
  completeInviteCreateIdempotency,
  stripAcceptUrlForReplay,
} = require("./inviteIdempotency");

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const SHARED_ADMIN_INVITE_TTL_MS = 72 * 60 * 60 * 1000;
const MAX_PENDING_INVITES = 50;
const E164_PHONE_RE = /^\+[1-9]\d{1,14}$/;

function normalizeEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

function normalizePhone(phone) {
  return String(phone || "").trim();
}

function cleanString(value) {
  return value == null ? "" : String(value).trim();
}

function tenantCallerRole(accessRole) {
  if (accessRole === "super_admin") return "account_admin";
  return accessRole;
}

function encodeMemberCursor(createdAt, id) {
  return Buffer.from(
    JSON.stringify({ createdAt: new Date(createdAt).toISOString(), id: String(id) }),
    "utf8"
  ).toString("base64url");
}

function decodeMemberCursor(cursor) {
  if (cursor == null || cursor === "") return null;
  if (typeof cursor !== "string") {
    const err = new Error("Invalid cursor");
    err.status = 400;
    throw err;
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!parsed?.createdAt || !mongoose.isValidObjectId(parsed.id)) {
      const err = new Error("Invalid cursor");
      err.status = 400;
      throw err;
    }
    return { createdAt: new Date(parsed.createdAt), id: parsed.id };
  } catch (err) {
    if (err?.status === 400) throw err;
    const invalid = new Error("Invalid cursor");
    invalid.status = 400;
    throw invalid;
  }
}

function encodeInviteCursor(createdAt, id) {
  return encodeMemberCursor(createdAt, id);
}

function decodeInviteCursor(cursor) {
  return decodeMemberCursor(cursor);
}

function validateAssignableRole(role) {
  if (role === "super_admin") {
    const err = new Error("super_admin is not assignable via the tenant API");
    err.status = 422;
    err.code = "role_not_assignable";
    throw err;
  }
  if (!ASSIGNABLE_ROLES.has(role)) {
    const err = new Error("Invalid role");
    err.status = 400;
    throw err;
  }
}

function remapLastAdminError(err) {
  if (err?.code === "last_admin") {
    err.status = 409;
    return err;
  }
  if (err?.status === 400 && /last account admin/i.test(err.message || "")) {
    err.status = 409;
    err.code = "last_admin";
  }
  return err;
}

async function accountOwnerUserId(orgId) {
  const account = await Account.findById(orgId).select("createdFromOwner createdBy").lean();
  return account?.createdFromOwner || account?.createdBy || null;
}

function callerCanSeeMemberContact(callerRole) {
  return permissionsForRole(tenantCallerRole(callerRole)).includes(PERMISSION.MEMBERS_INVITE);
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
    callerRole: tenantCallerRole(access.role),
  };
}

async function loadMemberDisplayNames(rows) {
  const userIds = rows.map((row) => row.user).filter(Boolean);
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } })
        .select("name displayName firstName lastName username")
        .lean()
    : [];
  const userById = new Map(users.map((u) => [String(u._id), u]));

  return rows.map((row) => {
    const linkedUser = row.user ? userById.get(String(row.user)) : null;
    const parts = linkedUser
      ? [linkedUser.firstName, linkedUser.lastName].filter(Boolean).join(" ").trim()
      : "";
    const name =
      parts ||
      linkedUser?.displayName ||
      linkedUser?.name ||
      linkedUser?.username ||
      (row.email ? row.email : null) ||
      (row.phone ? maskPhone(row.phone) : null) ||
      "Member";
    return { ...row, displayName: name };
  });
}

function formatMember(row, { includeContact = false, isOwner = false } = {}) {
  const payload = {
    id: String(row._id ?? row.id),
    userId: row.user ? String(row.user) : row.userId ?? null,
    name: row.displayName || row.name,
    role: row.role,
    status: row.status,
    isOwner: Boolean(isOwner),
    ...(row.createdAt ? { createdAt: row.createdAt } : {}),
    ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
  };
  const email = row.email || null;
  const phone = row.phone || null;
  if (includeContact) {
    if (email) payload.email = email;
    if (phone) payload.phone = phone;
  } else {
    if (email) payload.emailMasked = maskEmail(email);
    if (phone) payload.phoneMasked = maskPhone(phone);
  }
  return payload;
}

function memberListFilter(orgId) {
  const filter = { account: orgId, role: { $ne: "super_admin" }, status: "active" };
  const superEmail = process.env.SUPER_ADMIN_EMAIL
    ? normalizeEmail(process.env.SUPER_ADMIN_EMAIL)
    : null;
  if (superEmail) {
    filter.email = { $ne: superEmail };
  }
  return filter;
}

function applyAscendingCursor(filter, cursor) {
  if (!cursor) return;
  filter.$or = [
    { createdAt: { $gt: cursor.createdAt } },
    { createdAt: cursor.createdAt, _id: { $gt: cursor.id } },
  ];
}

function applyDescendingCursor(filter, cursor) {
  if (!cursor) return;
  filter.$or = [
    { createdAt: { $lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, _id: { $lt: cursor.id } },
  ];
}

async function listMembersPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_READ);
  const org = await getOrg(orgId, actor);
  const includeContact = callerCanSeeMemberContact(org.callerRole);

  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursor = decodeMemberCursor(query.cursor);
  const filter = memberListFilter(orgId);
  applyAscendingCursor(filter, cursor);

  const rows = await AccountMembership.find(filter)
    .sort({ createdAt: 1, _id: 1 })
    .limit(lim + 1)
    .lean();

  const hasMore = rows.length > lim;
  const slice = hasMore ? rows.slice(0, lim) : rows;
  const decorated = await loadMemberDisplayNames(slice);
  const ownerUserId = await accountOwnerUserId(orgId);
  const last = slice[slice.length - 1];
  const nextCursor = hasMore && last ? encodeMemberCursor(last.createdAt, last._id) : null;

  return {
    items: decorated.map((row) =>
      formatMember(row, {
        includeContact,
        isOwner: ownerUserId && row.user && String(row.user) === String(ownerUserId),
      })
    ),
    nextCursor,
  };
}

async function getMember(orgId, actor, memberId) {
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_READ);
  const org = await getOrg(orgId, actor);
  const row = await AccountMembership.findOne({ _id: memberId, account: orgId }).lean();
  if (!row || row.role === "super_admin") {
    const err = new Error("Member not found");
    err.status = 404;
    throw err;
  }
  const [decorated] = await loadMemberDisplayNames([row]);
  const ownerUserId = await accountOwnerUserId(orgId);
  return formatMember(decorated, {
    includeContact: callerCanSeeMemberContact(org.callerRole),
    isOwner: ownerUserId && row.user && String(row.user) === String(ownerUserId),
  });
}

async function updateMember(orgId, actor, memberId, body) {
  validateAssignableRole(body?.role);
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_UPDATE_ROLE);
  const before = await AccountMembership.findOne({ _id: memberId, account: orgId }).lean();
  try {
    await accountsService.updateMemberRole(orgId, actor, memberId, body.role);
    if (before && before.role !== body.role) {
      await appendMemberAudit(orgId, {
        action: "member.role_changed",
        actorUserId: actor._id,
        memberId,
        targetUserId: before.user || null,
        fromRole: before.role,
        toRole: body.role,
      });
    }
    const fresh = await AccountMembership.findOne({ _id: memberId, account: orgId }).lean();
    const org = await getOrg(orgId, actor);
    const [decorated] = await loadMemberDisplayNames([fresh]);
    const ownerUserId = await accountOwnerUserId(orgId);
    return formatMember(decorated, {
      includeContact: callerCanSeeMemberContact(org.callerRole),
      isOwner: ownerUserId && fresh?.user && String(fresh.user) === String(ownerUserId),
    });
  } catch (err) {
    throw remapLastAdminError(err);
  }
}

async function deleteMember(orgId, actor, memberId) {
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_REMOVE);
  const before = await AccountMembership.findOne({ _id: memberId, account: orgId }).lean();
  try {
    await accountsService.removeMember(orgId, actor, memberId);
    await appendMemberAudit(orgId, {
      action: "member.removed",
      actorUserId: actor._id,
      memberId,
      targetUserId: before?.user || null,
    });
  } catch (err) {
    throw remapLastAdminError(err);
  }
}

function listRoles() {
  return { items: BUILTIN_ROLES };
}

async function getMyPermissions(orgId, actor) {
  const org = await getOrg(orgId, actor);
  return { permissions: permissionsForRole(org.callerRole) };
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

function resolveInviteChannel(body) {
  const email = normalizeEmail(body?.email);
  const phone = normalizePhone(body?.phone);
  if (email && phone) {
    const err = new Error("Provide email or phone, not both");
    err.status = 422;
    throw err;
  }
  if (email) return { channel: "email", email, phone: null };
  if (phone) {
    if (!E164_PHONE_RE.test(phone)) {
      const err = new Error("phone must be in E.164 format");
      err.status = 422;
      throw err;
    }
    return { channel: "phone", email: null, phone };
  }
  return { channel: "link", email: null, phone: null };
}

function formatInvite(row, { includeContact = false, acceptUrl = null, expiresAt = null } = {}) {
  const email = row.email || null;
  const phone = row.phone || null;
  const payload = {
    id: String(row._id),
    role: row.role,
    status: row.status === "pending" || row.status === "invited" ? "pending" : row.status,
    channel: row.channel || row.inviteChannel || "link",
    delivery: "link",
    createdAt: row.createdAt,
    ...(expiresAt ? { expiresAt } : {}),
    ...(acceptUrl ? { acceptUrl } : {}),
  };
  if (includeContact) {
    if (email) payload.email = email;
    if (phone) payload.phone = phone;
  } else {
    if (email) payload.emailMasked = maskEmail(email);
    if (phone) payload.phoneMasked = maskPhone(phone);
  }
  return payload;
}

function formatLegacyMembershipInvite(row, options = {}) {
  return formatInvite(
    {
      _id: row._id,
      role: row.role,
      status: "pending",
      channel: row.inviteChannel || "email",
      email: row.email,
      phone: row.phone,
      createdAt: row.createdAt,
      inviteTokenExpiresAt: row.inviteTokenExpiresAt,
    },
    options
  );
}

async function assertInviteCapacity(orgId) {
  const pending = await countPendingInvites(orgId);
  if (pending >= MAX_PENDING_INVITES) {
    const err = new Error("Too many pending invites for this organization");
    err.status = 409;
    err.code = "too_many_invites";
    throw err;
  }
}

async function findInviteConflict(orgId, email, phone) {
  return findPendingInviteByContact(orgId, email, phone);
}

async function listInvitesPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.INVITES_READ);
  const org = await getOrg(orgId, actor);
  const includeContact = callerCanSeeMemberContact(org.callerRole);

  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursor = decodeInviteCursor(query.cursor);
  const { entries, nextCursor } = await listMergedPendingInvites(orgId, { limit: lim, cursor });

  return {
    items: entries.map(({ source, row }) =>
      source === "legacy"
        ? formatLegacyMembershipInvite(row, {
            includeContact,
            expiresAt: row.inviteTokenExpiresAt || undefined,
          })
        : formatInvite(row, {
            includeContact,
            expiresAt: row.inviteTokenExpiresAt || undefined,
          })
    ),
    nextCursor: nextCursor ? encodeInviteCursor(nextCursor.createdAt, nextCursor.id) : null,
  };
}

async function createInvite(orgId, actor, body, idempotencyKey) {
  const key = cleanString(idempotencyKey);
  if (!key) {
    const err = new Error("Idempotency-Key header is required");
    err.status = 400;
    err.code = "idempotency_key_required";
    throw err;
  }
  validateAssignableRole(body?.role);
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_INVITE);

  const requestHash = hashRequestBody(body);
  const reservation = await reserveInviteCreateIdempotency({
    orgId,
    idempotencyKey: key,
    requestHash,
  });
  if (!reservation.reserved && reservation.replay) {
    return { invite: stripAcceptUrlForReplay(reservation.replay), replayed: true };
  }

  const { channel, email, phone } = resolveInviteChannel(body);
  await assertInviteCapacity(orgId);

  if (email) {
    const activeMember = await AccountMembership.findOne({
      account: orgId,
      email,
      status: "active",
    }).lean();
    if (activeMember) {
      const err = new Error("User is already a member of this organization");
      err.status = 409;
      err.code = "already_member";
      throw err;
    }
  }
  if (phone) {
    const activeByPhone = await AccountMembership.findOne({
      account: orgId,
      phone,
      status: "active",
    }).lean();
    if (activeByPhone) {
      const err = new Error("User is already a member of this organization");
      err.status = 409;
      err.code = "already_member";
      throw err;
    }
  }

  const existing = await findInviteConflict(orgId, email, phone);
  if (existing) {
    const err = new Error("An invite is already pending for this contact");
    err.status = 409;
    err.code = "already_invited";
    throw err;
  }

  const [inviteDoc] = await SharedAdminOrgInvite.create([
    {
      org: orgId,
      role: body.role,
      channel,
      email,
      phone,
      status: "pending",
      invitedBy: isSuperAdminUser(actor) ? null : actor._id,
    },
  ]);

  const { inviteLink, expiresAt } = await mintInviteForOrgInvite(inviteDoc._id, {
    ttlMs: SHARED_ADMIN_INVITE_TTL_MS,
  });

  await appendMemberAudit(orgId, {
    action: "member.invited",
    actorUserId: actor._id,
    inviteId: inviteDoc._id,
    toRole: body.role,
  });

  const invite = formatInvite(inviteDoc.toObject(), {
    includeContact: true,
    acceptUrl: inviteLink,
    expiresAt,
  });

  const stored = await completeInviteCreateIdempotency(orgId, key, invite);
  return { invite: stored, replayed: false };
}

async function updateInviteRole(orgId, actor, inviteId, body) {
  validateAssignableRole(body?.role);
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_INVITE);
  const { fromRole, orgInvite, legacy } = await updatePendingInviteRole(orgId, inviteId, body.role);
  const auditInviteId = orgInvite ? orgInvite._id : legacy._id;
  await appendMemberAudit(orgId, {
    action: "invite.role_changed",
    actorUserId: actor._id,
    inviteId: auditInviteId,
    fromRole,
    toRole: body.role,
  });
  const org = await getOrg(orgId, actor);
  const includeContact = callerCanSeeMemberContact(org.callerRole);
  if (orgInvite) {
    const refreshed = await SharedAdminOrgInvite.findById(orgInvite._id).lean();
    return formatInvite(refreshed || orgInvite.toObject(), {
      includeContact,
      expiresAt: refreshed?.inviteTokenExpiresAt || undefined,
    });
  }
  const legacyRow = await AccountMembership.findById(legacy._id).lean();
  return formatLegacyMembershipInvite(legacyRow, {
    includeContact,
    expiresAt: legacyRow.inviteTokenExpiresAt || undefined,
  });
}

async function regenerateInvite(orgId, actor, inviteId) {
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_INVITE);
  const minted = await regeneratePendingInviteById(orgId, inviteId, {
    ttlMs: SHARED_ADMIN_INVITE_TTL_MS,
  });
  const inviteLink = minted.inviteLink;
  const expiresAt = minted.expiresAt;
  const orgInvite =
    (await SharedAdminOrgInvite.findOne({ _id: inviteId, org: orgId }).lean()) ||
    (await SharedAdminOrgInvite.findOne({
      legacyMembershipId: inviteId,
      org: orgId,
      status: "pending",
    }).lean());
  const legacy =
    orgInvite?.legacyMembershipId
      ? await AccountMembership.findById(orgInvite.legacyMembershipId).lean()
      : await AccountMembership.findOne({
          _id: inviteId,
          account: orgId,
          status: "invited",
        }).lean();
  const auditInviteId = orgInvite ? orgInvite._id : legacy?._id || inviteId;
  await appendMemberAudit(orgId, {
    action: "invite.link_regenerated",
    actorUserId: actor._id,
    inviteId: auditInviteId,
  });
  const org = await getOrg(orgId, actor);
  const includeContact = callerCanSeeMemberContact(org.callerRole);
  if (orgInvite) {
    const fresh = await SharedAdminOrgInvite.findById(orgInvite._id).lean();
    return formatInvite(fresh || orgInvite, {
      includeContact,
      acceptUrl: inviteLink,
      expiresAt,
    });
  }
  return formatLegacyMembershipInvite(legacy, {
    includeContact,
    acceptUrl: inviteLink,
    expiresAt,
  });
}

async function revokeInvite(orgId, actor, inviteId) {
  await assertOrgPermission(orgId, actor, PERMISSION.INVITES_REVOKE);
  await revokePendingInviteById(orgId, inviteId);
  await appendMemberAudit(orgId, {
    action: "invite.revoked",
    actorUserId: actor._id,
    inviteId,
  });
}

async function acceptInvite(actor, rawToken) {
  const token = cleanString(rawToken);
  if (!token) {
    const err = new Error("token is required");
    err.status = 400;
    throw err;
  }
  let userForAccept = actor;
  if (!userForAccept?.email && userForAccept?._id) {
    const profile = await User.findById(userForAccept._id).select("email").lean();
    if (profile?.email) {
      userForAccept = { ...userForAccept, email: profile.email };
    }
  }
  const tokenHash = hashInviteToken(token);
  const hasOrgInvite = await SharedAdminOrgInvite.exists({ inviteTokenHash: tokenHash });
  const result = hasOrgInvite
    ? await acceptSharedAdminOrgInvite(token, userForAccept)
    : await acceptInviteWithToken(token, userForAccept);
  const membership = await AccountMembership.findOne({
    account: result.accountId,
    user: actor._id,
    status: "active",
  }).lean();
  if (membership) {
    await appendMemberAudit(result.accountId, {
      action: "invite.accepted",
      actorUserId: actor._id,
      memberId: membership._id,
      targetUserId: actor._id,
      toRole: result.role,
    });
  }
  return {
    orgId: String(result.accountId),
    membershipId: membership ? String(membership._id) : null,
    role: result.role,
    status: "active",
  };
}

async function listMembersAuditPage(orgId, actor, query = {}) {
  await assertOrgPermission(orgId, actor, PERMISSION.MEMBERS_AUDIT);
  const lim = Math.min(Math.max(Number(query.limit) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const cursor = decodeMemberCursor(query.cursor);
  const filter = { org: orgId };
  applyDescendingCursor(filter, cursor);

  const rows = await SharedAdminMemberAuditEvent.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(lim + 1)
    .lean();

  const hasMore = rows.length > lim;
  const slice = hasMore ? rows.slice(0, lim) : rows;
  const last = slice[slice.length - 1];
  const nextCursor = hasMore && last ? encodeMemberCursor(last.createdAt, last._id) : null;

  return {
    items: slice.map(formatAuditEntry),
    nextCursor,
  };
}

module.exports = {
  getOrg,
  listMembersPage,
  getMember,
  updateMember,
  deleteMember,
  listRoles,
  getMyPermissions,
  updateOrg,
  listInvitesPage,
  createInvite,
  updateInviteRole,
  regenerateInvite,
  revokeInvite,
  acceptInvite,
  listMembersAuditPage,
  encodeMemberCursor,
  decodeMemberCursor,
  tenantCallerRole,
  SHARED_ADMIN_INVITE_TTL_MS,
};