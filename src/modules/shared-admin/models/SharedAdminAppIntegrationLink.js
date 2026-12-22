const mongoose = require("mongoose");

const sharedAdminAppIntegrationLinkSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    integrationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminIntegration",
      required: true,
      index: true,
    },
    appId: { type: mongoose.Schema.Types.ObjectId, ref: "Portfolio", required: true },
    externalRef: { type: String, default: null, maxlength: 128 },
    active: { type: Boolean, default: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sharedAdminAppIntegrationLinkSchema.index(
  { org: 1, integrationId: 1, appId: 1 },
  { unique: true }
);

module.exports =
  mongoose.models.SharedAdminAppIntegrationLink ||
  mongoose.model("SharedAdminAppIntegrationLink", sharedAdminAppIntegrationLinkSchema);