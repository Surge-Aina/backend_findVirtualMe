const mongoose = require("mongoose");
const { DELIVERY_TTL_DAYS } = require("../integrations/integrationsConstants");

const sharedAdminInboundIntegrationEventSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    provider: { type: String, required: true, trim: true, maxlength: 80 },
    eventId: { type: String, required: true, trim: true, maxlength: 200 },
    type: { type: String, required: true, maxlength: 120 },
    processed: { type: Boolean, default: false },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    receivedAt: { type: Date, default: () => new Date() },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + DELIVERY_TTL_DAYS * 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: false }
);

sharedAdminInboundIntegrationEventSchema.index(
  { provider: 1, eventId: 1 },
  { unique: true }
);
sharedAdminInboundIntegrationEventSchema.index({ org: 1, receivedAt: -1 });
sharedAdminInboundIntegrationEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports =
  mongoose.models.SharedAdminInboundIntegrationEvent ||
  mongoose.model("SharedAdminInboundIntegrationEvent", sharedAdminInboundIntegrationEventSchema);