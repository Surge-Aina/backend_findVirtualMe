const crypto = require("crypto");
const mongoose = require("mongoose");
const Account = require("../account-teams/models/Account");
const AccountMembership = require("../account-teams/models/AccountMembership");
const User = require("../../shared/models/User");
const SharedAdminOrgInvite = require("./models/SharedAdminOrgInvite");
const { hashInviteToken, buildInviteLink } = require("../account-teams/accountInvite.service");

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
    const err = new Error("Invalid invite");
    err.status = 404;
    err.code = "invalid_invite";
    throw err;
  }
  const profile = await User.findById(user._id).select("email phone phoneVerified").lean();
  const email = normalizeEmail(profile?.email || user.email);
  if (!email) {
    const err = new Error("Invalid invite");
    err.status = 404;
    err.code = "invalid_invite";
    throw err;
  }

  const tokenHash = hashInviteToken(rawToken);
  const now = new Date();
  const invite = await SharedAdminOrgInvite.findOne({ inviteTokenHash: tokenHash });
  if (!invite || invite.status !== "pending" || invite.inviteRevokedAt) {
    const err = new Error("Invite is not valid");
    err.status = 404;
    err.code = "invalid_invite";
    throw err;
  }
  if (!invite.inviteTokenExpiresAt || invite.inviteTokenExpiresAt < now) {
    const err = new Error("Invite is not valid");
    err.status = 404;
    err.code = "invalid_invite";
    throw err;
  }
  if (invite.inviteTokenUsedAt) {
    const err = new Error("Invite is not valid");
    err.status = 404;
    err.code = "invalid_invite";
    throw err;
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
        const err = new Error("Invite is not valid");
        err.status = 404;
        err.code = "invalid_invite";
        throw err;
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

module.exports = {
  mintInviteForOrgInvite,
  acceptSharedAdminOrgInvite,
  revokeOrgInvite,
  loadUserVerifiedPhoneE164,
};