const mongoose = require("mongoose");

const CREATE_INVITE_OPERATION = "create_invite";

const idempotencySchema = new mongoose.Schema(
  {
    org: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Account",
      required: true,
      index: true,
    },
    operation: {
      type: String,
      required: true,
      default: CREATE_INVITE_OPERATION,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
    },
    requestHash: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "completed"],
      default: "pending",
    },
    responseBody: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  { timestamps: true }
);

idempotencySchema.index({ org: 1, operation: 1, idempotencyKey: 1 }, { unique: true });
idempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = {
  CREATE_INVITE_OPERATION,
  SharedAdminInviteIdempotency:
    mongoose.models.SharedAdminInviteIdempotency ||
    mongoose.model(
      "SharedAdminInviteIdempotency",
      idempotencySchema,
      "shared_admin_invite_idempotency"
    ),
};