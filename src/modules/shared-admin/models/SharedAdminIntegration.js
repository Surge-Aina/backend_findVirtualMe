const mongoose = require("mongoose");

const sealedField = {
  keyVersion: { type: String, required: true },
  ciphertext: { type: String, required: true },
  iv: { type: String, required: true },
  authTag: { type: String, required: true },
};

const sharedAdminIntegrationSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    provider: { type: String, required: true, trim: true, maxlength: 40 },
    externalRef: { type: String, required: true, trim: true, maxlength: 128, default: "default" },
    status: {
      type: String,
      enum: ["connected", "disconnected", "error"],
      default: "connected",
      index: true,
    },
    apiKeySealed: sealedField,
    apiSecretSealed: { type: new mongoose.Schema(sealedField, { _id: false }), default: null },
    inboundSecretSealed: sealedField,
    keyLast4: { type: String, required: true, maxlength: 4 },
    lastTestAt: { type: Date, default: null },
  },
  { timestamps: true }
);

sharedAdminIntegrationSchema.index(
  { org: 1, provider: 1, externalRef: 1 },
  { unique: true }
);

module.exports =
  mongoose.models.SharedAdminIntegration ||
  mongoose.model("SharedAdminIntegration", sharedAdminIntegrationSchema);