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
      enum: [
        "order.created",
        "order.cancelled",
        "order.payment_recorded",
        "order.payment_voided",
      ],
    },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports =
  mongoose.models.SharedAdminOrderEvent ||
  mongoose.model("SharedAdminOrderEvent", sharedAdminOrderEventSchema);