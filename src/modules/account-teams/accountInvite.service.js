const crypto = require("crypto");
const AccountMembership = require("./models/AccountMembership");
const Account = require("./models/Account");
const { sendWorkspaceInviteEmail, isSmtpConfigured } = require("../../shared/services/emailService");

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

function hashInviteToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken)).digest("hex");
}

function generateRawInviteToken() {
  return crypto.randomBytes(32).toString("hex");
}

function buildInviteLink(rawToken) {
  const base = String(process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
  return `${base}/invite/accept?token=${encodeURIComponent(rawToken)}`;
}

function invalidInviteError(message = "Invite is not valid") {
  const err = new Error(message);
  err.status = 404;
  err.code = "invalid_invite";
  return err;
}

async function revokeInvitesForMembership(membershipId) {
  await AccountMembership.updateOne(
    { _id: membershipId },
    { $set: { inviteRevokedAt: new Date(), inviteTokenHash: null, inviteTokenExpiresAt: null } }
  );
}

async function applyInviteTokenToMembership(membershipId, { rawToken, expiresAt }) {
  const tokenHash = hashInviteToken(rawToken);
  await AccountMembership.updateOne(
    { _id: membershipId },
    {
      $set: {
        inviteTokenHash: tokenHash,
        inviteTokenExpiresAt: expiresAt,
        inviteTokenUsedAt: null,
        inviteRevokedAt: null,
      },
    }
  );
  return tokenHash;
}

async function mintInviteForMembership(membershipId, options = {}) {
  const ttlMs =
    typeof options.ttlMs === "number" && options.ttlMs > 0 ? options.ttlMs : INVITE_TTL_MS;
  const rawToken = generateRawInviteToken();
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);
  await AccountMembership.updateOne(
    { _id: membershipId },
    {
      $set: {
        inviteTokenHash: tokenHash,
        inviteTokenExpiresAt: expiresAt,
        inviteTokenUsedAt: null,
        inviteRevokedAt: null,
      },
    }
  );
  return { rawToken, expiresAt, inviteLink: buildInviteLink(rawToken) };
}

async function mintInviteForMembershipIfAbsent(membershipId, options = {}) {
  const ttlMs =
    typeof options.ttlMs === "number" && options.ttlMs > 0 ? options.ttlMs : INVITE_TTL_MS;
  const rawToken = generateRawInviteToken();
  const tokenHash = hashInviteToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);
  const updated = await AccountMembership.findOneAndUpdate(
    {
      _id: membershipId,
      status: "invited",
      inviteRevokedAt: null,
      inviteTokenHash: null,
    },
    {
      $set: {
        inviteTokenHash: tokenHash,
        inviteTokenExpiresAt: expiresAt,
        inviteTokenUsedAt: null,
      },
    },
    { new: true }
  );
  if (!updated) return null;
  return { rawToken, expiresAt, inviteLink: buildInviteLink(rawToken), tokenHash };
}

function sendInviteEmailIfConfigured({ toEmail, inviteLink, accountName, role }) {
  if (!isSmtpConfigured()) {
    return { emailSent: false, emailProvider: null };
  }
  void sendWorkspaceInviteEmail({
    toEmail,
    inviteLink,
    accountName,
    role,
  })
    .then(() => {
      console.log(JSON.stringify({ event: "workspace_invite_email_sent" }));
    })
    .catch((err) => {
      console.error(
        JSON.stringify({
          event: "workspace_invite_email_failed",
          error: err?.message || "send_failed",
        })
      );
    });
  return { emailSent: false, emailProvider: "smtp" };
}

async function acceptInviteWithToken(rawToken, user) {
  if (!rawToken || !user?._id || !user?.email) {
    throw invalidInviteError();
  }
  const tokenHash = hashInviteToken(rawToken);
  const now = new Date();
  const membership = await AccountMembership.findOne({
    inviteTokenHash: tokenHash,
  });

  if (
    !membership ||
    membership.inviteRevokedAt ||
    membership.inviteTokenUsedAt ||
    membership.status !== "invited"
  ) {
    throw invalidInviteError();
  }

  if (!membership.inviteTokenExpiresAt || membership.inviteTokenExpiresAt < now) {
    throw invalidInviteError();
  }
  if (normalizeEmail(membership.email) !== normalizeEmail(user.email)) {
    const err = new Error("This invite was sent to a different email address");
    err.status = 403;
    throw err;
  }

  membership.inviteTokenUsedAt = now;
  membership.inviteTokenExpiresAt = null;
  membership.inviteTokenHash = null;
  membership.user = user._id;
  membership.status = "active";
  await membership.save();

  const account = await Account.findById(membership.account).select("name").lean();

  return {
    accountId: membership.account,
    accountName: account?.name || "Workspace",
    role: membership.role,
  };
}

module.exports = {
  mintInviteForMembership,
  mintInviteForMembershipIfAbsent,
  applyInviteTokenToMembership,
  revokeInvitesForMembership,
  acceptInviteWithToken,
  sendInviteEmailIfConfigured,
  buildInviteLink,
  hashInviteToken,
  invalidInviteError,
  INVITE_TTL_MS,
};