const mongoose = require("mongoose");

const sharedAdminPartnerApiKeySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    keyPrefix: { type: String, required: true, maxlength: 32 },
    keyLast4: { type: String, required: true, maxlength: 4 },
    keyHash: { type: String, required: true, select: false },
    revokedAt: { type: Date, default: null, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sharedAdminPartnerApiKeySchema.index({ org: 1, createdAt: -1 });

module.exports =
  mongoose.models.SharedAdminPartnerApiKey ||
  mongoose.model("SharedAdminPartnerApiKey", sharedAdminPartnerApiKeySchema);