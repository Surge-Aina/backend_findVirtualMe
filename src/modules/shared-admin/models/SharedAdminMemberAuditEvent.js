const mongoose = require("mongoose");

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
      enum: [
        "member_role_changed",
        "member_removed",
        "invite_created",
        "invite_revoked",
        "invite_role_changed",
        "invite_regenerated",
        "invite_accepted",
      ],
    },
    actorUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    targetMemberId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AccountMembership",
      default: null,
    },
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditSchema.index({ org: 1, createdAt: 1, _id: 1 });

module.exports =
  mongoose.models.SharedAdminMemberAuditEvent ||
  mongoose.model("SharedAdminMemberAuditEvent", auditSchema, "shared_admin_member_audit");