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

async function revokeInvitesForMembership(membershipId) {
  await AccountMembership.updateOne(
    { _id: membershipId },
    { $set: { inviteRevokedAt: new Date(), inviteTokenHash: null, inviteTokenExpiresAt: null } }
  );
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
    const err = new Error("Invalid invite");
    err.status = 400;
    throw err;
  }
  const tokenHash = hashInviteToken(rawToken);
  const now = new Date();
  const membership = await AccountMembership.findOne({
    inviteTokenHash: tokenHash,
  });

  if (!membership || membership.inviteRevokedAt) {
    const err = new Error("Invite is not valid");
    err.status = 400;
    throw err;
  }

  if (
    membership.status === "active" &&
    membership.user &&
    String(membership.user) === String(user._id)
  ) {
    const account = await Account.findById(membership.account).select("name").lean();
    return {
      accountId: membership.account,
      accountName: account?.name || "Workspace",
      role: membership.role,
    };
  }

  if (membership.status !== "invited" || membership.inviteTokenUsedAt) {
    const err = new Error("Invite is not valid");
    err.status = 400;
    throw err;
  }
  if (!membership.inviteTokenExpiresAt || membership.inviteTokenExpiresAt < now) {
    const err = new Error("Invite has expired");
    err.status = 410;
    throw err;
  }
  if (normalizeEmail(membership.email) !== normalizeEmail(user.email)) {
    const err = new Error("This invite was sent to a different email address");
    err.status = 403;
    throw err;
  }

  membership.inviteTokenUsedAt = now;
  membership.inviteTokenExpiresAt = null;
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
  revokeInvitesForMembership,
  acceptInviteWithToken,
  sendInviteEmailIfConfigured,
  buildInviteLink,
  hashInviteToken,
  INVITE_TTL_MS,
};