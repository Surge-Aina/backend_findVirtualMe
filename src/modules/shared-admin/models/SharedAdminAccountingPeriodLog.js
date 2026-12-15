const mongoose = require("mongoose");

const periodLogEntrySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    action: { type: String, enum: ["close", "reopen"], required: true },
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    previousClosedThrough: { type: String, default: null, maxlength: 10 },
    closedThrough: { type: String, default: null, maxlength: 10 },
    reason: { type: String, default: "", maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

periodLogEntrySchema.index({ org: 1, at: -1, _id: -1 });

module.exports =
  mongoose.models.SharedAdminAccountingPeriodLog ||
  mongoose.model("SharedAdminAccountingPeriodLog", periodLogEntrySchema);