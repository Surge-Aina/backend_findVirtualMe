const mongoose = require("mongoose");

const sealedField = {
  keyVersion: { type: String, required: true },
  ciphertext: { type: String, required: true },
  iv: { type: String, required: true },
  authTag: { type: String, required: true },
};

const sharedAdminWebhookEndpointSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    url: { type: String, required: true, maxlength: 2000 },
    description: { type: String, default: null, maxlength: 200 },
    events: { type: [String], required: true },
    enabled: { type: Boolean, default: true },
    secretSealed: sealedField,
    previousSecretSealed: {
      type: {
        keyVersion: { type: String },
        ciphertext: { type: String },
        iv: { type: String },
        authTag: { type: String },
      },
      default: null,
    },
    secretLast4: { type: String, required: true, maxlength: 4 },
    secretRotatedAt: { type: Date, default: null },
    previousSecretExpiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

sharedAdminWebhookEndpointSchema.index({ org: 1, createdAt: -1 });

module.exports =
  mongoose.models.SharedAdminWebhookEndpoint ||
  mongoose.model("SharedAdminWebhookEndpoint", sharedAdminWebhookEndpointSchema);