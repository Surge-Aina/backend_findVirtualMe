const mongoose = require("mongoose");

const sharedAdminOrderNumberSequenceSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    seq: { type: Number, required: true, min: 0 },
  },
  { timestamps: true }
);

sharedAdminOrderNumberSequenceSchema.index({ org: 1 }, { unique: true });

module.exports =
  mongoose.models.SharedAdminOrderNumberSequence ||
  mongoose.model("SharedAdminOrderNumberSequence", sharedAdminOrderNumberSequenceSchema);