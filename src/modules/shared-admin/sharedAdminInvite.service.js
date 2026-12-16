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

async function mintInviteForOrgInvite(inviteId, { ttlMs }) {
  const rawToken = generateRawInviteToken();
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);
  await SharedAdminOrgInvite.updateOne(
    { _id: inviteId },
    {
      $set: {
        inviteTokenHash: tokenHash,
        inviteTokenExpiresAt: expiresAt,
        inviteTokenUsedAt: null,
        inviteRevokedAt: null,
        status: "pending",
      },
    }
  );
  return { rawToken, expiresAt, inviteLink: buildInviteLink(rawToken) };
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

async function revokeOrgInvite(inviteId) {
  await SharedAdminOrgInvite.updateOne(
    { _id: inviteId, status: "pending" },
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

async function syncLegacyMembershipInvitesToOrg(orgId) {
  const legacyRows = await AccountMembership.find({
    account: orgId,
    status: "invited",
    inviteRevokedAt: null,
    inviteTokenHash: { $ne: null },
  }).lean();

  for (const row of legacyRows) {
    const email = row.email ? normalizeEmail(row.email) : null;
    const pendingDup =
      email &&
      (await SharedAdminOrgInvite.findOne({
        org: orgId,
        email,
        status: "pending",
      }).lean());
    if (pendingDup) {
      await AccountMembership.deleteOne({ _id: row._id });
      continue;
    }
    await SharedAdminOrgInvite.create({
      org: orgId,
      role: row.role,
      channel: row.inviteChannel || "email",
      email,
      phone: row.phone || null,
      status: "pending",
      invitedBy: row.invitedBy || null,
      inviteTokenHash: row.inviteTokenHash,
      inviteTokenExpiresAt: row.inviteTokenExpiresAt,
      inviteTokenUsedAt: row.inviteTokenUsedAt,
    });
    await AccountMembership.deleteOne({ _id: row._id });
  }
}

async function createEmailOrgInviteForAccount(accountId, { email, role, invitedBy, ttlMs }) {
  const normalized = normalizeEmail(email);
  const [inviteDoc] = await SharedAdminOrgInvite.create([
    {
      org: accountId,
      role,
      channel: "email",
      email: normalized,
      phone: null,
      status: "pending",
      invitedBy: invitedBy || null,
    },
  ]);
  const minted = await mintInviteForOrgInvite(inviteDoc._id, {
    ttlMs: typeof ttlMs === "number" && ttlMs > 0 ? ttlMs : ACCOUNT_TEAMS_INVITE_TTL_MS,
  });
  return { inviteDoc, ...minted };
}

async function countPendingOrgInvites(orgId) {
  await syncLegacyMembershipInvitesToOrg(orgId);
  return SharedAdminOrgInvite.countDocuments({
    org: orgId,
    status: "pending",
    inviteRevokedAt: null,
  });
}

async function findPendingInviteByContact(orgId, email, phone) {
  await syncLegacyMembershipInvitesToOrg(orgId);
  const emailNorm = email ? normalizeEmail(email) : null;
  const queries = [];
  if (emailNorm) {
    queries.push({ org: orgId, email: emailNorm, status: "pending" });
  }
  if (phone) {
    queries.push({ org: orgId, phone, status: "pending" });
  }
  if (!queries.length) return null;
  return SharedAdminOrgInvite.findOne({ $or: queries }).lean();
}

module.exports = {
  mintInviteForOrgInvite,
  acceptSharedAdminOrgInvite,
  revokeOrgInvite,
  loadUserVerifiedPhoneE164,
  syncLegacyMembershipInvitesToOrg,
  createEmailOrgInviteForAccount,
  countPendingOrgInvites,
  findPendingInviteByContact,
};