const mongoose = require("mongoose");

const COMPLETE_OPERATION = "order_complete";

const sharedAdminOrderCompleteIdempotencySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    operation: { type: String, required: true, default: COMPLETE_OPERATION, maxlength: 40 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "SharedAdminOrder", required: true },
    responseBody: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

sharedAdminOrderCompleteIdempotencySchema.index(
  { org: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);

module.exports = {
  COMPLETE_OPERATION,
  SharedAdminOrderCompleteIdempotency:
    mongoose.models.SharedAdminOrderCompleteIdempotency ||
    mongoose.model("SharedAdminOrderCompleteIdempotency", sharedAdminOrderCompleteIdempotencySchema),
};