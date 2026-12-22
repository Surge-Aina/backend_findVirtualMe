const mongoose = require("mongoose");
const { IDEMPOTENCY_TTL_HOURS } = require("../integrations/integrationsConstants");

const sharedAdminIntegrationsIdempotencySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    operation: { type: String, required: true, maxlength: 64 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 255 },
    requestHash: { type: String, required: true },
    status: { type: String, enum: ["pending", "completed"], default: "pending" },
    responseBody: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000),
    },
  },
  { timestamps: true }
);

sharedAdminIntegrationsIdempotencySchema.index(
  { org: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);
sharedAdminIntegrationsIdempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports =
  mongoose.models.SharedAdminIntegrationsIdempotency ||
  mongoose.model("SharedAdminIntegrationsIdempotency", sharedAdminIntegrationsIdempotencySchema);