const mongoose = require("mongoose");

const sharedAdminOrderNoteSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminOrder",
      required: true,
      index: true,
    },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sharedAdminOrderNoteSchema.index({ org: 1, orderId: 1, _id: -1 });

module.exports =
  mongoose.models.SharedAdminOrderNote ||
  mongoose.model("SharedAdminOrderNote", sharedAdminOrderNoteSchema);