const mongoose = require("mongoose");

const AUDIT_ACTIONS = [
  "member.invited",
  "member.role_changed",
  "member.removed",
  "invite.role_changed",
  "invite.link_regenerated",
  "invite.revoked",
  "invite.accepted",
];

const auditSchema = new mongoose.Schema(
  {
    org: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: true,
      index: true,
    },
    action: {
      type: String,
      required: true,
      enum: AUDIT_ACTIONS,
    },
    actorUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    memberId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AccountMembership",
      default: null,
    },
    inviteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminOrgInvite",
      default: null,
    },
    targetUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    fromRole: {
      type: String,
      default: null,
    },
    toRole: {
      type: String,
      default: null,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditSchema.index({ org: 1, createdAt: -1, _id: -1 });

module.exports =
  mongoose.models.SharedAdminMemberAuditEvent ||
  mongoose.model("SharedAdminMemberAuditEvent", auditSchema, "shared_admin_member_audit");
module.exports.AUDIT_ACTIONS = AUDIT_ACTIONS;