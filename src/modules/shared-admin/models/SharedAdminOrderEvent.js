const mongoose = require("mongoose");

const sharedAdminOrderEventSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminOrder",
      required: true,
      index: true,
    },
    eventType: {
      type: String,
      required: true,
      enum: ["order.payment_recorded", "order.payment_voided"],
    },
    payload: {
      orderEventId: { type: String, required: true },
      orderId: { type: String, required: true },
      paymentId: { type: String, required: true },
      customerId: { type: String, default: null },
      amount: { type: Number, required: true },
      currency: { type: String, required: true, maxlength: 3 },
      paymentStatus: { type: String, required: true },
      totals: { type: mongoose.Schema.Types.Mixed, required: true },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports =
  mongoose.models.SharedAdminOrderEvent ||
  mongoose.model("SharedAdminOrderEvent", sharedAdminOrderEventSchema);