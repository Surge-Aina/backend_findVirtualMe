const mongoose = require("mongoose");

const sharedAdminWebhookDeliveryAttemptSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    deliveryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminWebhookDelivery",
      required: true,
      index: true,
    },
    attemptNumber: { type: Number, required: true, min: 1 },
    trigger: {
      type: String,
      enum: ["initial", "automatic_retry", "manual_retry"],
      required: true,
    },
    outcome: { type: String, enum: ["delivered", "failed"], required: true },
    httpStatus: { type: Number, default: null },
    latencyMs: { type: Number, default: null, min: 0 },
    error: { type: String, default: null, maxlength: 200 },
    attemptedAt: { type: Date, required: true, default: () => new Date() },
    publicId: { type: String, default: null, maxlength: 64 },
  },
  { timestamps: false }
);

sharedAdminWebhookDeliveryAttemptSchema.index({ deliveryId: 1, attemptNumber: 1 }, { unique: true });

module.exports =
  mongoose.models.SharedAdminWebhookDeliveryAttempt ||
  mongoose.model(
    "SharedAdminWebhookDeliveryAttempt",
    sharedAdminWebhookDeliveryAttemptSchema,
    "shared_admin_webhook_delivery_attempts"
  );