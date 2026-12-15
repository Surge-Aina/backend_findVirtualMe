const mongoose = require("mongoose");
const { PAYMENT_METHODS } = require("../orderPaymentState");

const sharedAdminPaymentSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminOrder",
      required: true,
      index: true,
    },
    amount: { type: Number, required: true, min: 1 },
    method: { type: String, required: true, enum: PAYMENT_METHODS },
    note: { type: String, default: "", maxlength: 500, trim: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    voidedAt: { type: Date, default: null },
    voidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sharedAdminPaymentSchema.index({ org: 1, orderId: 1, createdAt: -1 });
sharedAdminPaymentSchema.index({ org: 1, createdAt: 1 });
sharedAdminPaymentSchema.index(
  { org: 1, voidedAt: 1 },
  { partialFilterExpression: { voidedAt: { $type: "date" } } }
);

module.exports =
  mongoose.models.SharedAdminPayment ||
  mongoose.model("SharedAdminPayment", sharedAdminPaymentSchema);