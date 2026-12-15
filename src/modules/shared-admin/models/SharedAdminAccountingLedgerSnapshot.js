const mongoose = require("mongoose");

const sharedAdminAccountingLedgerSnapshotSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    closedThrough: { type: String, required: true, maxlength: 10 },
    takenAt: { type: Date, required: true },
    takenBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    entries: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sharedAdminAccountingLedgerSnapshotSchema.index({ org: 1, closedThrough: 1 }, { unique: true });

module.exports =
  mongoose.models.SharedAdminAccountingLedgerSnapshot ||
  mongoose.model("SharedAdminAccountingLedgerSnapshot", sharedAdminAccountingLedgerSnapshotSchema);