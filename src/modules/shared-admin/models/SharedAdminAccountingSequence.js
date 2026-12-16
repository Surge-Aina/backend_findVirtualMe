const mongoose = require("mongoose");

const KINDS = ["receipt", "invoice", "credit_note"];

const sharedAdminAccountingSequenceSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    kind: { type: String, enum: KINDS, required: true },
    nextNumber: { type: Number, default: 1, min: 1 },
  },
  { timestamps: true }
);

sharedAdminAccountingSequenceSchema.index({ org: 1, kind: 1 }, { unique: true });

module.exports = {
  ACCOUNTING_SEQUENCE_KINDS: KINDS,
  SharedAdminAccountingSequence:
    mongoose.models.SharedAdminAccountingSequence ||
    mongoose.model("SharedAdminAccountingSequence", sharedAdminAccountingSequenceSchema),
};