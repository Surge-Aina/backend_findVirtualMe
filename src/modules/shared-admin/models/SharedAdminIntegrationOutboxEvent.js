const mongoose = require("mongoose");

const sharedAdminIntegrationOutboxEventSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    envelopeId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true, index: true },
    envelope: { type: mongoose.Schema.Types.Mixed, required: true },
    fanOutStarted: { type: Boolean, default: false },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports =
  mongoose.models.SharedAdminIntegrationOutboxEvent ||
  mongoose.model("SharedAdminIntegrationOutboxEvent", sharedAdminIntegrationOutboxEventSchema);