const mongoose = require("mongoose");

const RECORD_OPERATION = "create_order_payment";
const VOID_OPERATION = "void_order_payment";

const sharedAdminOrderPaymentIdempotencySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    operation: { type: String, required: true, maxlength: 40 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
    scopeKey: { type: String, required: true, maxlength: 256 },
    requestHash: { type: String, required: true, maxlength: 128 },
    status: {
      type: String,
      enum: ["pending", "completed"],
      default: "completed",
    },
    responseBody: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

sharedAdminOrderPaymentIdempotencySchema.index(
  { org: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);

module.exports = {
  RECORD_OPERATION,
  VOID_OPERATION,
  SharedAdminOrderPaymentIdempotency:
    mongoose.models.SharedAdminOrderPaymentIdempotency ||
    mongoose.model(
      "SharedAdminOrderPaymentIdempotency",
      sharedAdminOrderPaymentIdempotencySchema
    ),
};