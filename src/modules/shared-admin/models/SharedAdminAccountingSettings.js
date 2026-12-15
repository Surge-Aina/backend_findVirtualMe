const mongoose = require("mongoose");

const sharedAdminAccountingSettingsSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, unique: true },
    timezone: { type: String, default: "UTC", maxlength: 64 },
    timezoneLocked: { type: Boolean, default: false },
    closedThrough: { type: String, default: null, maxlength: 10 },
  },
  { timestamps: true }
);

module.exports =
  mongoose.models.SharedAdminAccountingSettings ||
  mongoose.model("SharedAdminAccountingSettings", sharedAdminAccountingSettingsSchema);