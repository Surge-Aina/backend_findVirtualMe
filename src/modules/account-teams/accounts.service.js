const mongoose = require("mongoose");
const Account = require("./models/Account");
const AccountMembership = require("./models/AccountMembership");
const User = require("../../shared/models/User");
const Portfolio = require("../portfolios/models/Portfolio");
const { ROLE_RANK } = require("./accountAccess.service");
const { isSuperAdminUser, logSuperAdminAction } = require("./superAdmin.service");
const { isAdminShellEnabledForAccount } = require("../../shared/config/adminShell");
const { isSharedAdminApiEnabled } = require("../../shared/config/sharedAdminApi");

function normalizeEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

async function requireAccountAdmin(accountId, userId) {
  const membership = await AccountMembership.findOne({
    account: accountId,
    user: userId,
    status: "active",
    role: "account_admin",
  }).lean();
  if (membership) return membership;
  const err = new Error("Forbidden");
  err.status = 403;
  throw err;
}

async function requireActiveAccountMember(accountId, userId) {
  const membership = await AccountMembership.findOne({
    account: accountId,
    user: userId,
    status: "active",
    role: { $in: ["account_admin", "editor", "viewer"] },
  }).lean();
  if (membership) return membership;
  const err = new Error("Forbidden");
  err.status = 403;
  throw err;
}

const DEFAULT_MEMBER_DISPLAY_NAME = "Default Display Name";

function memberDisplayName(user) {
  if (!user) return null;
  const parts = [user.firstName, user.lastName].filter(Boolean);
  const composed = parts.join(" ").trim();
  if (composed) return composed;
  const displayName = String(user.displayName || "").trim();
  if (displayName && displayName !== DEFAULT_MEMBER_DISPLAY_NAME) return displayName;
  const name = String(user.name || "").trim();
  if (name && name !== DEFAULT_MEMBER_DISPLAY_NAME) return name;
  return user.username || null;
}

const GENERIC_WORKSPACE_NAME = "Workspace";

function defaultWorkspaceNameForUser(user) {
  const businessName = String(user?.businessName || "").trim();
  if (businessName) return businessName.slice(0, 80);
  const personName = memberDisplayName(user);
  if (personName) return `${personName}'s workspace`.slice(0, 80);
  const emailLocal = String(user?.email || "")
    .split("@")[0]
    .replace(/[._+-]+/g, " ")
    .trim();
  if (emailLocal) {
    const titled = emailLocal.replace(/\b\w/g, (ch) => ch.toUpperCase());
    return `${titled}'s workspace`.slice(0, 80);
  }
  return GENERIC_WORKSPACE_NAME;
}

function resolveAccountDisplayName(account, user) {
  const accountName = String(account?.name || "").trim();
  if (accountName && accountName !== GENERIC_WORKSPACE_NAME) return accountName;
  return defaultWorkspaceNameForUser(user);
}

async function listAccountsForUser(user) {
  if (isSuperAdminUser(user)) {
    const accounts = await Account.find({}).sort({ updatedAt: -1 }).lean();
    const ownerIds = [
      ...new Set(
        accounts
          .map((a) => a.createdFromOwner || a.createdBy)
          .filter(Boolean)
          .map((id) => String(id))
      ),
    ];
    const owners = ownerIds.length
      ? await User.find({ _id: { $in: ownerIds } })
          .select("businessName firstName lastName name displayName username")
          .lean()
      : [];
    const ownerById = new Map(owners.map((o) => [String(o._id), o]));
    return accounts.map((a) => {
      const ownerId = a.createdFromOwner || a.createdBy;
      const ownerProfile = ownerId ? ownerById.get(String(ownerId)) : null;
      return {
        id: a._id,
        name: resolveAccountDisplayName(a, ownerProfile),
        role: "super_admin",
        features: { adminShell: isAdminShellEnabledForAccount(a._id, user) },
      };
    });
  }
  const memberships = await AccountMembership.find({
    user: user._id,
    status: "active",
  })
    .sort({ updatedAt: -1 })
    .lean();
  if (!memberships.length) return [];

  const accountIds = memberships.map((m) => m.account);
  const accounts = await Account.find({ _id: { $in: accountIds } }).lean();
  const byId = new Map(accounts.map((a) => [String(a._id), a]));

  const ownerIds = [
    ...new Set(
      accounts
        .map((a) => a.createdFromOwner || a.createdBy)
        .filter(Boolean)
        .map((id) => String(id))
    ),
  ];
  const adminMemberships = await AccountMembership.find({
    account: { $in: accountIds },
    role: "account_admin",
    status: "active",
  })
    .select("account user")
    .lean();
  for (const row of adminMemberships) {
    if (row.user) ownerIds.push(String(row.user));
  }
  const uniqueOwnerIds = [...new Set(ownerIds)];
  const owners = uniqueOwnerIds.length
    ? await User.find({ _id: { $in: uniqueOwnerIds } })
        .select("businessName firstName lastName name displayName username")
        .lean()
    : [];
  const ownerById = new Map(owners.map((o) => [String(o._id), o]));

  return memberships.map((m) => {
    const account = byId.get(String(m.account));
    const accountOwnerId = account?.createdFromOwner || account?.createdBy;
    const adminUserId = adminMemberships.find(
      (row) => String(row.account) === String(m.account)
    )?.user;
    const ownerProfile =
      (accountOwnerId && ownerById.get(String(accountOwnerId))) ||
      (adminUserId && ownerById.get(String(adminUserId))) ||
      (m.role === "account_admin" ? user : null);
    return {
      id: m.account,
      name: resolveAccountDisplayName(account, ownerProfile),
      role: m.role,
      features: { adminShell: isAdminShellEnabledForAccount(m.account, user) },
    };
  });
}

async function requireOrgReadAccess(accountId, actor) {
  if (isSuperAdminUser(actor)) {
    logSuperAdminAction(actor._id, "org_read", { accountId });
    return { role: "super_admin" };
  }
  const membership = await AccountMembership.findOne({
    account: accountId,
    user: actor._id,
    status: "active",
    role: { $in: ["account_admin", "editor", "viewer"] },
  }).lean();
  if (membership) return membership;
  const err = new Error("Organization not found");
  err.status = 404;
  throw err;
}

async function listMembers(accountId, actor, options = {}) {
  const { orgReadAccess = false } = options;
  let includeEmails = false;
  if (isSuperAdminUser(actor)) {
    logSuperAdminAction(actor._id, "list_members", { accountId });
    includeEmails = true;
  } else {
    const actorMembership = orgReadAccess
      ? await requireOrgReadAccess(accountId, actor)
      : await requireActiveAccountMember(accountId, actor._id);
    includeEmails = actorMembership.role === "account_admin";
  }

  const rows = await AccountMembership.find({ account: accountId })
    .sort({ createdAt: 1, _id: 1 })
    .lean();

  const superEmail = process.env.SUPER_ADMIN_EMAIL
    ? String(process.env.SUPER_ADMIN_EMAIL).trim().toLowerCase()
    : null;

  const filtered = rows
    .filter((row) => row.role !== "super_admin")
    .filter((row) => !superEmail || normalizeEmail(row.email) !== superEmail);

  const userIds = filtered.map((row) => row.user).filter(Boolean);
  const users = userIds.length
    ? await User.find({ _id: { $in: userIds } })
        .select("name displayName firstName lastName username")
        .lean()
    : [];
  const userById = new Map(users.map((u) => [String(u._id), u]));

  const memberPayloads = filtered.map((row) => {
    const linkedUser = row.user ? userById.get(String(row.user)) : null;
    const name =
      memberDisplayName(linkedUser) ||
      (row.email ? row.email : null) ||
      (row.status === "invited" ? "Invited member" : "Member");
    const payload = {
      id: row._id,
      userId: row.user ? String(row.user) : null,
      name,
      role: row.role,
      status: row.status,
    };
    if (includeEmails) {
      payload.email = row.email;
      payload.createdAt = row.createdAt;
      payload.updatedAt = row.updatedAt;
    }
    return payload;
  });

  const orgOnlyInvites = await listOrgOnlyPendingInvitesForMembersList(accountId);
  for (const invite of orgOnlyInvites) {
    const payload = {
      id: invite._id,
      userId: null,
      name: invite.email || "Invited member",
      role: invite.role,
      status: "invited",
    };
    if (includeEmails) {
      payload.email = invite.email;
      payload.createdAt = invite.createdAt;
      payload.updatedAt = invite.updatedAt;
    }
    memberPayloads.push(payload);
  }

  return memberPayloads;
}

/** Same visibility rules as listMembers (viewer+ read, emails for admins only). */
async function listMembersForOrgReader(accountId, actor) {
  return listMembers(accountId, actor, { orgReadAccess: true });
}

const {
  mintInviteForMembershipIfAbsent,
  revokeInvitesForMembership,
  sendInviteEmailIfConfigured,
  acceptInviteWithToken,
  hashInviteToken,
  INVITE_TTL_MS,
} = require("./accountInvite.service");
const SharedAdminOrgInvite = require("../shared-admin/models/SharedAdminOrgInvite");
const {
  findPendingInviteByContact,
  acceptSharedAdminOrgInvite,
  revokePendingInviteById,
  linkOrgInviteToLegacyMembership,
  listOrgOnlyPendingInvitesForMembersList,
} = require("../shared-admin/sharedAdminInvite.service");

async function addMemberByEmail(accountId, actor, { email, role }) {
  if (!["account_admin", "editor", "viewer"].includes(role)) {
    const err = new Error("Invalid role");
    err.status = 400;
    throw err;
  }

  const normalized = normalizeEmail(email);

  if (isSuperAdminUser(actor)) {
    logSuperAdminAction(actor._id, "add_member", { accountId, role });
  } else {
    await requireAccountAdmin(accountId, actor._id);
  }

  const existingMembership = await AccountMembership.findOne({
    account: accountId,
    email: normalized,
  }).lean();
  if (existingMembership?.status === "active") {
    const err = new Error("This email is already an active member of the workspace");
    err.status = 409;
    throw err;
  }

  const pendingInvite = await findPendingInviteByContact(accountId, normalized, null);
  if (pendingInvite) {
    const err = new Error("An invite is already pending for this contact");
    err.status = 409;
    err.code = "already_invited";
    throw err;
  }

  const invitedBy = isSuperAdminUser(actor) ? null : actor._id;
  const alreadyInvitedError = () => {
    const dup = new Error("An invite is already pending for this contact");
    dup.status = 409;
    dup.code = "already_invited";
    return dup;
  };

  try {
    const claimFilter = {
      account: accountId,
      email: normalized,
      status: { $ne: "active" },
      $nor: [{ status: "invited", inviteRevokedAt: null }],
    };
    const membership = await AccountMembership.findOneAndUpdate(
      claimFilter,
      {
        $set: {
          user: null,
          role,
          status: "invited",
          invitedBy,
          inviteChannel: "email",
          inviteRevokedAt: null,
          inviteTokenUsedAt: null,
          inviteTokenHash: null,
          inviteTokenExpiresAt: null,
        },
        $setOnInsert: {
          account: accountId,
          email: normalized,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    );

    if (!membership) {
      throw alreadyInvitedError();
    }

    const minted = await mintInviteForMembershipIfAbsent(membership._id, {
      ttlMs: INVITE_TTL_MS,
    });
    if (!minted) {
      throw alreadyInvitedError();
    }
    const { inviteLink, expiresAt, rawToken, tokenHash: mintedHash } = minted;
    const refreshed = { inviteTokenHash: mintedHash, inviteTokenExpiresAt: expiresAt };

    if (isSharedAdminApiEnabled()) {
      await linkOrgInviteToLegacyMembership({
        orgId: accountId,
        membershipId: membership._id,
        role,
        email: normalized,
        invitedBy,
        inviteTokenHash: refreshed.inviteTokenHash || hashInviteToken(rawToken),
        inviteTokenExpiresAt: refreshed.inviteTokenExpiresAt || expiresAt,
      });
    }

    const account = await Account.findById(accountId).select("name").lean();
    const emailResult = await sendInviteEmailIfConfigured({
      toEmail: normalized,
      inviteLink,
      accountName: account?.name || "Workspace",
      role,
    });

    console.log(
      JSON.stringify({
        event: "workspace_invite_created",
        accountId: String(accountId),
        membershipId: String(membership._id),
        emailSent: emailResult.emailSent,
      })
    );

    return {
      member: {
        id: membership._id,
        userId: null,
        email: membership.email,
        name: membership.email,
        role: membership.role,
        status: membership.status,
      },
      invite: {
        inviteLink,
        expiresAt,
        emailSent: emailResult.emailSent,
        emailProvider: emailResult.emailProvider,
      },
    };
  } catch (err) {
    if (err?.code === 11000) {
      throw alreadyInvitedError();
    }
    throw err;
  }
}

function lastAdminError(message) {
  const err = new Error(message);
  err.status = 409;
  err.code = "last_admin";
  return err;
}

async function withAccountMembershipSerialization(accountId, work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      await Account.updateOne({ _id: accountId }, { $set: { updatedAt: new Date() } }, { session });
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function countOtherActiveAdmins(accountId, excludeMembershipId, session) {
  return AccountMembership.countDocuments({
    account: accountId,
    role: "account_admin",
    status: "active",
    _id: { $ne: excludeMembershipId },
  }).session(session);
}

async function updateMemberRole(accountId, actor, membershipId, role) {
  if (!["account_admin", "editor", "viewer"].includes(role)) {
    const err = new Error("Invalid role");
    err.status = 400;
    throw err;
  }
  if (isSuperAdminUser(actor)) {
    logSuperAdminAction(actor._id, "update_member_role", { accountId, membershipId, role });
  } else {
    await requireAccountAdmin(accountId, actor._id);
  }

  return withAccountMembershipSerialization(accountId, async (session) => {
    const target = await AccountMembership.findOne({
      _id: membershipId,
      account: accountId,
    }).session(session);
    if (!target) {
      const err = new Error("Membership not found");
      err.status = 404;
      throw err;
    }

    const shouldGuardLastAdmin =
      !isSuperAdminUser(actor) &&
      target.role === "account_admin" &&
      role !== "account_admin" &&
      target.status === "active";

    if (shouldGuardLastAdmin) {
      const others = await countOtherActiveAdmins(accountId, membershipId, session);
      if (others < 1) {
        throw lastAdminError("Cannot demote the last account admin");
      }
    }

    target.role = role;
    await target.save({ session });
    if (shouldGuardLastAdmin) {
      const adminCount = await AccountMembership.countDocuments({
        account: accountId,
        role: "account_admin",
        status: "active",
      }).session(session);
      if (adminCount < 1) {
        throw lastAdminError("Cannot demote the last account admin");
      }
    }
    return {
      id: target._id,
      userId: target.user ? String(target.user) : null,
      email: target.email,
      role: target.role,
      status: target.status,
    };
  });
}

async function removeMember(accountId, actor, membershipId) {
  if (isSuperAdminUser(actor)) {
    logSuperAdminAction(actor._id, "remove_member", { accountId, membershipId });
  } else {
    await requireAccountAdmin(accountId, actor._id);
  }

  const pendingMembership = await AccountMembership.findOne({
    _id: membershipId,
    account: accountId,
    status: "invited",
    inviteRevokedAt: null,
  }).lean();
  const pendingOrgInvite = await SharedAdminOrgInvite.findOne({
    _id: membershipId,
    org: accountId,
    status: "pending",
    inviteRevokedAt: null,
  }).lean();
  if (pendingMembership || pendingOrgInvite) {
    await revokePendingInviteById(accountId, membershipId);
    return { removed: true };
  }

  await withAccountMembershipSerialization(accountId, async (session) => {
    const target = await AccountMembership.findOne({
      _id: membershipId,
      account: accountId,
    }).session(session);
    if (!target) {
      const err = new Error("Membership not found");
      err.status = 404;
      throw err;
    }

    const shouldGuardLastAdmin =
      !isSuperAdminUser(actor) &&
      target.role === "account_admin" &&
      target.status === "active";

    if (shouldGuardLastAdmin) {
      const others = await countOtherActiveAdmins(accountId, membershipId, session);
      if (others < 1) {
        throw lastAdminError("Cannot remove the last account admin");
      }
    }

    await AccountMembership.updateOne(
      { _id: membershipId },
      {
        $set: {
          inviteRevokedAt: new Date(),
          inviteTokenHash: null,
          inviteTokenExpiresAt: null,
        },
      }
    ).session(session);
    await AccountMembership.deleteOne({ _id: membershipId }).session(session);
    if (shouldGuardLastAdmin) {
      const adminCount = await AccountMembership.countDocuments({
        account: accountId,
        role: "account_admin",
        status: "active",
      }).session(session);
      if (adminCount < 1) {
        throw lastAdminError("Cannot remove the last account admin");
      }
    }
    return { removed: true };
  });

  return { removed: true };
}

async function acceptAccountInvite(actor, rawToken) {
  const tokenHash = hashInviteToken(rawToken);
  const hasOrgInvite = await SharedAdminOrgInvite.exists({ inviteTokenHash: tokenHash });
  if (hasOrgInvite) {
    return acceptSharedAdminOrgInvite(rawToken, actor);
  }
  return acceptInviteWithToken(rawToken, actor);
}

async function updateAccount(actor, accountId, { name } = {}) {
  const membership = await requireAccountAdmin(accountId, actor._id);
  const trimmed = String(name || "").trim();
  if (!trimmed) {
    const err = new Error("Workspace name is required");
    err.status = 400;
    throw err;
  }
  if (trimmed.length > 80) {
    const err = new Error("Workspace name must be 80 characters or fewer");
    err.status = 400;
    throw err;
  }
  const account = await Account.findByIdAndUpdate(
    accountId,
    { $set: { name: trimmed } },
    { new: true, runValidators: true }
  ).lean();
  if (!account) {
    const err = new Error("Account not found");
    err.status = 404;
    throw err;
  }
  return { id: account._id, name: account.name, role: membership.role };
}

async function createAccount(actor, { name } = {}) {
  if (isSuperAdminUser(actor)) {
    const err = new Error("Super admin cannot create accounts via this endpoint");
    err.status = 403;
    throw err;
  }
  const actorProfile = await User.findById(actor._id)
    .select("businessName firstName lastName name displayName username email")
    .lean();
  const account = await Account.create({
    name: name?.trim() || defaultWorkspaceNameForUser(actorProfile || actor),
    createdBy: actor._id,
  });
  const email = normalizeEmail(actor.email);
  await AccountMembership.create({
    account: account._id,
    user: actor._id,
    email,
    role: "account_admin",
    status: "active",
  });
  return { id: account._id, name: account.name, role: "account_admin" };
}

async function getPortfoliosForAccount(user, accountId) {
  if (!accountId) {
    return Portfolio.find({ owner: user._id }).sort({ updatedAt: -1 }).lean();
  }
  if (isSuperAdminUser(user)) {
    return Portfolio.find({ account: accountId }).sort({ updatedAt: -1 }).lean();
  }
  const membership = await AccountMembership.findOne({
    account: accountId,
    user: user._id,
    status: "active",
  }).lean();
  if (!membership) {
    const err = new Error("Forbidden");
    err.status = 403;
    throw err;
  }
  return Portfolio.find({ account: accountId }).sort({ updatedAt: -1 }).lean();
}

function assertRoleAtLeast(membership, minRole) {
  if (!membership) return false;
  return ROLE_RANK[membership.role] >= ROLE_RANK[minRole];
}

module.exports = {
  listAccountsForUser,
  listMembers,
  listMembersForOrgReader,
  requireOrgReadAccess,
  requireActiveAccountMember,
  memberDisplayName,
  addMemberByEmail,
  acceptAccountInvite,
  updateMemberRole,
  removeMember,
  createAccount,
  updateAccount,
  defaultWorkspaceNameForUser,
  getPortfoliosForAccount,
  requireAccountAdmin,
  requireActiveAccountMember,
  assertRoleAtLeast,
  normalizeEmail,
};