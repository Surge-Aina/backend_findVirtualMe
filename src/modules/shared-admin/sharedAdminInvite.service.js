const crypto = require("crypto");
const mongoose = require("mongoose");
const Account = require("../account-teams/models/Account");
const AccountMembership = require("../account-teams/models/AccountMembership");
const User = require("../../shared/models/User");
const SharedAdminOrgInvite = require("./models/SharedAdminOrgInvite");
const {
  hashInviteToken,
  buildInviteLink,
  invalidInviteError,
  revokeInvitesForMembership,
  mintInviteForMembership,
  INVITE_TTL_MS: ACCOUNT_TEAMS_INVITE_TTL_MS,
} = require("../account-teams/accountInvite.service");

function generateRawInviteToken() {
  return crypto.randomBytes(32).toString("hex");
}

function normalizeEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

function legacyInviteFilter(accountId) {
  return {
    account: accountId,
    status: "invited",
    inviteRevokedAt: null,
  };
}

function orgInviteFilter(orgId) {
  return {
    org: orgId,
    status: "pending",
    inviteRevokedAt: null,
  };
}

async function mintInviteForOrgInvite(inviteId, { ttlMs }) {
  return rotatePendingOrgInviteToken(inviteId, { ttlMs });
}

async function rotatePendingOrgInviteToken(orgInviteId, { ttlMs }) {
  const invite = await SharedAdminOrgInvite.findById(orgInviteId).select("legacyMembershipId").lean();
  if (!invite) {
    const err = new Error("Invite not found");
    err.status = 404;
    throw err;
  }
  const rawToken = generateRawInviteToken();
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await SharedAdminOrgInvite.updateOne(
        { _id: orgInviteId },
        {
          $set: {
            inviteTokenHash: tokenHash,
            inviteTokenExpiresAt: expiresAt,
            inviteTokenUsedAt: null,
            inviteRevokedAt: null,
            status: "pending",
          },
        },
        { session }
      );
      if (invite.legacyMembershipId) {
        await AccountMembership.updateOne(
          { _id: invite.legacyMembershipId, status: "invited" },
          {
            $set: {
              inviteTokenHash: tokenHash,
              inviteTokenExpiresAt: expiresAt,
              inviteTokenUsedAt: null,
              inviteRevokedAt: null,
            },
          },
          { session }
        );
      }
    });
  } finally {
    await session.endSession();
  }
  return { rawToken, expiresAt, inviteLink: buildInviteLink(rawToken), tokenHash };
}

async function loadUserVerifiedPhoneE164(userId) {
  const user = await User.findById(userId).select("phone phoneVerified").lean();
  if (!user?.phoneVerified || !user.phone) return null;
  const phone = String(user.phone).trim();
  if (!/^\+[1-9]\d{1,14}$/.test(phone)) return null;
  return phone;
}

async function acceptSharedAdminOrgInvite(rawToken, user) {
  if (!rawToken || !user?._id) {
    throw invalidInviteError();
  }
  const profile = await User.findById(user._id).select("email phone phoneVerified").lean();
  const email = normalizeEmail(profile?.email || user.email);
  if (!email) {
    throw invalidInviteError();
  }

  const tokenHash = hashInviteToken(rawToken);
  const now = new Date();
  const invite = await SharedAdminOrgInvite.findOne({ inviteTokenHash: tokenHash });
  if (
    !invite ||
    invite.status !== "pending" ||
    invite.inviteRevokedAt ||
    invite.inviteTokenUsedAt ||
    !invite.inviteTokenExpiresAt ||
    invite.inviteTokenExpiresAt < now
  ) {
    throw invalidInviteError();
  }

  if (invite.channel === "email") {
    if (normalizeEmail(invite.email) !== email) {
      const err = new Error("This invite was sent to a different email address");
      err.status = 403;
      throw err;
    }
  } else if (invite.channel === "phone") {
    const userPhone = await loadUserVerifiedPhoneE164(user._id);
    if (!userPhone || userPhone !== invite.phone) {
      const err = new Error("This invite requires a matching verified phone number");
      err.status = 403;
      throw err;
    }
  }

  const existingActive = await AccountMembership.findOne({
    account: invite.org,
    user: user._id,
    status: "active",
  }).lean();
  if (existingActive) {
    const err = new Error("User is already a member of this organization");
    err.status = 409;
    err.code = "already_member";
    throw err;
  }

  const session = await mongoose.startSession();
  let membership;
  try {
    await session.withTransaction(async () => {
      const fresh = await SharedAdminOrgInvite.findOne({ _id: invite._id }).session(session);
      if (!fresh || fresh.status !== "pending" || fresh.inviteTokenUsedAt) {
        throw invalidInviteError();
      }
      const dup = await AccountMembership.findOne({
        account: invite.org,
        user: user._id,
        status: "active",
      }).session(session);
      if (dup) {
        const err = new Error("User is already a member of this organization");
        err.status = 409;
        err.code = "already_member";
        throw err;
      }

      const legacyId = invite.legacyMembershipId;
      if (legacyId) {
        const legacy = await AccountMembership.findOne({
          _id: legacyId,
          account: invite.org,
          status: "invited",
        }).session(session);
        if (legacy) {
          legacy.inviteTokenUsedAt = now;
          legacy.inviteTokenExpiresAt = null;
          legacy.inviteTokenHash = null;
          legacy.user = user._id;
          legacy.status = "active";
          await legacy.save({ session });
          membership = legacy;
        }
      }

      if (!membership) {
        [membership] = await AccountMembership.create(
          [
            {
              account: invite.org,
              user: user._id,
              email,
              phone: invite.channel === "phone" ? invite.phone : null,
              role: invite.role,
              status: "active",
              inviteChannel: null,
            },
          ],
          { session }
        );
      }

      await SharedAdminOrgInvite.updateOne(
        { _id: invite._id },
        {
          $set: {
            status: "accepted",
            inviteTokenUsedAt: now,
            inviteTokenExpiresAt: null,
            acceptedMembershipId: membership._id,
          },
        },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  const account = await Account.findById(invite.org).select("name").lean();
  return {
    accountId: invite.org,
    accountName: account?.name || "Workspace",
    role: invite.role,
    membershipId: membership._id,
  };
}

async function revokeOrgInviteDoc(orgInvite) {
  if (!orgInvite) return;
  await SharedAdminOrgInvite.updateOne(
    { _id: orgInvite._id, status: "pending" },
    {
      $set: {
        status: "revoked",
        inviteRevokedAt: new Date(),
        inviteTokenHash: null,
        inviteTokenExpiresAt: null,
      },
    }
  );
}

async function revokeLegacyMembershipInvite(membership) {
  if (!membership) return;
  await revokeInvitesForMembership(membership._id);
  await AccountMembership.deleteOne({ _id: membership._id, status: "invited" });
}

async function revokePendingInviteById(orgId, inviteId) {
  const orgInvite = await SharedAdminOrgInvite.findOne({
    _id: inviteId,
    org: orgId,
    status: "pending",
    inviteRevokedAt: null,
  });
  if (orgInvite) {
    await revokeOrgInviteDoc(orgInvite);
    if (orgInvite.legacyMembershipId) {
      const legacy = await AccountMembership.findOne({
        _id: orgInvite.legacyMembershipId,
        account: orgId,
        status: "invited",
      });
      await revokeLegacyMembershipInvite(legacy);
    }
    return { revoked: true, inviteId: String(orgInvite._id) };
  }

  const legacy = await AccountMembership.findOne({
    _id: inviteId,
    account: orgId,
    status: "invited",
    inviteRevokedAt: null,
  });
  if (legacy) {
    await revokeLegacyMembershipInvite(legacy);
    const linked = await SharedAdminOrgInvite.findOne({
      legacyMembershipId: legacy._id,
      org: orgId,
      status: "pending",
    });
    await revokeOrgInviteDoc(linked);
    return { revoked: true, inviteId: String(legacy._id) };
  }

  const err = new Error("Invite not found");
  err.status = 404;
  throw err;
}

async function findPendingInviteByContact(orgId, email, phone) {
  const emailNorm = email ? normalizeEmail(email) : null;
  if (emailNorm) {
    const legacy = await AccountMembership.findOne({
      ...legacyInviteFilter(orgId),
      email: emailNorm,
    }).lean();
    if (legacy) return { source: "legacy", row: legacy };
    const org = await SharedAdminOrgInvite.findOne({
      ...orgInviteFilter(orgId),
      email: emailNorm,
    }).lean();
    if (org) return { source: "org", row: org };
  }
  if (phone) {
    const legacyPhone = await AccountMembership.findOne({
      ...legacyInviteFilter(orgId),
      phone,
    }).lean();
    if (legacyPhone) return { source: "legacy", row: legacyPhone };
    const orgPhone = await SharedAdminOrgInvite.findOne({
      ...orgInviteFilter(orgId),
      phone,
    }).lean();
    if (orgPhone) return { source: "org", row: orgPhone };
  }
  return null;
}

async function countPendingInvites(orgId) {
  const orgRows = await SharedAdminOrgInvite.find(orgInviteFilter(orgId)).select("_id legacyMembershipId").lean();
  const linked = new Set(
    orgRows.map((row) => (row.legacyMembershipId ? String(row.legacyMembershipId) : null)).filter(Boolean)
  );
  const legacyOnly = await AccountMembership.countDocuments({
    ...legacyInviteFilter(orgId),
    _id: { $nin: [...linked] },
  });
  return orgRows.length + legacyOnly;
}

function compareInviteDesc(a, b) {
  const at = new Date(a.createdAt).getTime();
  const bt = new Date(b.createdAt).getTime();
  if (at !== bt) return bt - at;
  return String(b._id).localeCompare(String(a._id));
}

async function listMergedPendingInvites(orgId, { limit, cursor }) {
  const orgRows = await SharedAdminOrgInvite.find(orgInviteFilter(orgId)).lean();
  const linked = new Set(
    orgRows
      .map((row) => (row.legacyMembershipId ? String(row.legacyMembershipId) : null))
      .filter(Boolean)
  );
  const legacyRows = await AccountMembership.find(legacyInviteFilter(orgId)).lean();
  const legacyOnly = legacyRows.filter((row) => !linked.has(String(row._id)));

  const merged = [
    ...orgRows.map((row) => ({ source: "org", row })),
    ...legacyOnly.map((row) => ({ source: "legacy", row })),
  ].sort((a, b) => compareInviteDesc(a.row, b.row));

  let start = 0;
  if (cursor) {
    const cursorTime = new Date(cursor.createdAt).getTime();
    start = merged.findIndex(
      (entry) =>
        new Date(entry.row.createdAt).getTime() === cursorTime &&
        String(entry.row._id) === String(cursor.id)
    );
    if (start >= 0) start += 1;
    else start = 0;
  }

  const slice = merged.slice(start, start + limit + 1);
  const hasMore = slice.length > limit;
  const page = hasMore ? slice.slice(0, limit) : slice;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last
      ? {
          createdAt: last.row.createdAt,
          id: last.row._id,
        }
      : null;

  return { entries: page, nextCursor };
}

async function linkOrgInviteToLegacyMembership({
  orgId,
  membershipId,
  role,
  email,
  invitedBy,
  inviteTokenHash,
  inviteTokenExpiresAt,
}) {
  return SharedAdminOrgInvite.create({
    org: orgId,
    role,
    channel: "email",
    email: normalizeEmail(email),
    phone: null,
    status: "pending",
    invitedBy: invitedBy || null,
    legacyMembershipId: membershipId,
    inviteTokenHash,
    inviteTokenExpiresAt,
    inviteTokenUsedAt: null,
    inviteRevokedAt: null,
  });
}

async function updatePendingInviteRole(orgId, inviteId, role) {
  let orgInvite = await SharedAdminOrgInvite.findOne({
    _id: inviteId,
    org: orgId,
    status: "pending",
    inviteRevokedAt: null,
  });
  let legacy = null;
  if (!orgInvite) {
    legacy = await AccountMembership.findOne({
      _id: inviteId,
      account: orgId,
      status: "invited",
      inviteRevokedAt: null,
    });
    if (!legacy) {
      const err = new Error("Invite not found");
      err.status = 404;
      throw err;
    }
    orgInvite = await SharedAdminOrgInvite.findOne({
      legacyMembershipId: legacy._id,
      org: orgId,
      status: "pending",
      inviteRevokedAt: null,
    });
  } else if (orgInvite.legacyMembershipId) {
    legacy = await AccountMembership.findOne({
      _id: orgInvite.legacyMembershipId,
      account: orgId,
      status: "invited",
      inviteRevokedAt: null,
    });
  }
  const fromRole = orgInvite?.role ?? legacy?.role;
  if (legacy) {
    legacy.role = role;
    await legacy.save();
  }
  if (orgInvite) {
    orgInvite.role = role;
    await orgInvite.save();
  }
  return { fromRole, orgInvite, legacy };
}

async function regeneratePendingInviteById(orgId, inviteId, { ttlMs } = {}) {
  const ttl = typeof ttlMs === "number" && ttlMs > 0 ? ttlMs : ACCOUNT_TEAMS_INVITE_TTL_MS;
  const orgInvite = await SharedAdminOrgInvite.findOne({
    _id: inviteId,
    org: orgId,
    status: "pending",
    inviteRevokedAt: null,
  });
  if (orgInvite) {
    return rotatePendingOrgInviteToken(orgInvite._id, { ttlMs: ttl });
  }
  const legacy = await AccountMembership.findOne({
    _id: inviteId,
    account: orgId,
    status: "invited",
    inviteRevokedAt: null,
  });
  if (!legacy) {
    const err = new Error("Invite not found");
    err.status = 404;
    throw err;
  }
  const linked = await SharedAdminOrgInvite.findOne({
    legacyMembershipId: legacy._id,
    org: orgId,
    status: "pending",
    inviteRevokedAt: null,
  });
  if (linked) {
    return rotatePendingOrgInviteToken(linked._id, { ttlMs: ttl });
  }
  return mintInviteForMembership(legacy._id, { ttlMs: ttl });
}

async function listOrgOnlyPendingInvitesForMembersList(accountId) {
  const legacyEmails = new Set(
    (
      await AccountMembership.find({
        account: accountId,
        status: { $in: ["active", "invited"] },
      })
        .select("email")
        .lean()
    ).map((row) => normalizeEmail(row.email))
  );
  const orgRows = await SharedAdminOrgInvite.find({
    ...orgInviteFilter(accountId),
    $or: [{ legacyMembershipId: null }, { legacyMembershipId: { $exists: false } }],
  }).lean();
  return orgRows.filter((row) => {
    if (!row.email) return true;
    return !legacyEmails.has(normalizeEmail(row.email));
  });
}

module.exports = {
  mintInviteForOrgInvite,
  rotatePendingOrgInviteToken,
  acceptSharedAdminOrgInvite,
  revokePendingInviteById,
  loadUserVerifiedPhoneE164,
  findPendingInviteByContact,
  countPendingInvites,
  listMergedPendingInvites,
  linkOrgInviteToLegacyMembership,
  listOrgOnlyPendingInvitesForMembersList,
  updatePendingInviteRole,
  regeneratePendingInviteById,
};