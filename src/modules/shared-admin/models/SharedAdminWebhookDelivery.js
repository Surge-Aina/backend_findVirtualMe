const mongoose = require("mongoose");
const { DELIVERY_TTL_DAYS } = require("../integrations/integrationsConstants");

function deliveryExpiresAt() {
  return new Date(Date.now() + DELIVERY_TTL_DAYS * 24 * 60 * 60 * 1000);
}

const sharedAdminWebhookDeliverySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    endpointId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminWebhookEndpoint",
      required: true,
      index: true,
    },
    endpointUrl: { type: String, required: true },
    envelopeId: { type: String, required: true, index: true },
    eventType: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ["pending", "delivered", "failed"],
      default: "pending",
      index: true,
    },
    attemptCount: { type: Number, default: 0, min: 0 },
    nextAttemptAt: { type: Date, default: () => new Date(), index: true },
    lockedUntil: { type: Date, default: null, index: true },
    lastSignedAt: { type: Number, default: 0 },
    lastHttpStatus: { type: Number, default: null },
    lastError: { type: String, default: null, maxlength: 200 },
    lastLatencyMs: { type: Number, default: null, min: 0 },
    nextAttemptTrigger: {
      type: String,
      enum: ["initial", "automatic_retry", "manual_retry"],
      default: "initial",
    },
    rawBody: { type: String, default: "" },
    envelopeSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, default: deliveryExpiresAt },
  },
  { timestamps: true }
);

sharedAdminWebhookDeliverySchema.index({ org: 1, createdAt: -1 });
sharedAdminWebhookDeliverySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sharedAdminWebhookDeliverySchema.index(
  { org: 1, endpointId: 1, envelopeId: 1 },
  { unique: true }
);

module.exports =
  mongoose.models.SharedAdminWebhookDelivery ||
  mongoose.model("SharedAdminWebhookDelivery", sharedAdminWebhookDeliverySchema);