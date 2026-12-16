const mongoose = require("mongoose");

const INVITE_CHANNELS = ["email", "phone", "link"];
const INVITE_STATUSES = ["pending", "accepted", "revoked", "expired"];

const sharedAdminOrgInviteSchema = new mongoose.Schema(
  {
    org: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ["account_admin", "editor", "viewer"],
      required: true,
    },
    channel: {
      type: String,
      enum: INVITE_CHANNELS,
      required: true,
    },
    email: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
    },
    phone: {
      type: String,
      trim: true,
      default: null,
    },
    status: {
      type: String,
      enum: INVITE_STATUSES,
      default: "pending",
      index: true,
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    inviteTokenHash: {
      type: String,
      default: null,
      index: true,
      sparse: true,
    },
    inviteTokenExpiresAt: { type: Date, default: null },
    inviteTokenUsedAt: { type: Date, default: null },
    inviteRevokedAt: { type: Date, default: null },
    acceptedMembershipId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AccountMembership",
      default: null,
    },
    legacyMembershipId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AccountMembership",
      default: null,
      index: true,
      sparse: true,
    },
  },
  { timestamps: true }
);

sharedAdminOrgInviteSchema.index(
  { org: 1, email: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending", email: { $type: "string" } },
  }
);
sharedAdminOrgInviteSchema.index(
  { org: 1, phone: 1 },
  {
    unique: true,
    partialFilterExpression: { status: "pending", phone: { $type: "string" } },
  }
);
sharedAdminOrgInviteSchema.index({ org: 1, status: 1, createdAt: -1 });

module.exports =
  mongoose.models.SharedAdminOrgInvite ||
  mongoose.model("SharedAdminOrgInvite", sharedAdminOrgInviteSchema);
module.exports.INVITE_CHANNELS = INVITE_CHANNELS;
module.exports.INVITE_STATUSES = INVITE_STATUSES;