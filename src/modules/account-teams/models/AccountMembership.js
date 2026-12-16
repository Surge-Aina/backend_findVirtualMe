const mongoose = require("mongoose");

const ROLES = ["account_admin", "editor", "viewer"];

const membershipSchema = new mongoose.Schema(
  {
    account: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      sparse: true,
    },
    email: {
      type: String,
      lowercase: true,
      trim: true,
      required: true,
      index: true,
    },
    phone: {
      type: String,
      trim: true,
      default: null,
      index: true,
      sparse: true,
    },
    inviteChannel: {
      type: String,
      enum: ["email", "phone", "link"],
      default: null,
    },
    role: {
      type: String,
      enum: ROLES,
      required: true,
    },
    status: {
      type: String,
      enum: ["active", "invited"],
      default: "active",
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    inviteTokenHash: {
      type: String,
      default: null,
      index: true,
      sparse: true,
    },
    inviteTokenExpiresAt: {
      type: Date,
      default: null,
    },
    inviteTokenUsedAt: {
      type: Date,
      default: null,
    },
    inviteRevokedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

membershipSchema.index(
  { account: 1, user: 1 },
  {
    unique: true,
    partialFilterExpression: { user: { $exists: true, $type: "objectId" } },
  }
);
membershipSchema.index({ account: 1, email: 1 }, { unique: true });

module.exports =
  mongoose.models.AccountMembership ||
  mongoose.model("AccountMembership", membershipSchema, "account_memberships");

module.exports.MEMBERSHIP_ROLES = ROLES;