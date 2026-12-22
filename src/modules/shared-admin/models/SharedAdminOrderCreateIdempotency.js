const mongoose = require("mongoose");

const CREATE_ORDER_OPERATION = "order_create";

const sharedAdminOrderCreateIdempotencySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    operation: { type: String, required: true, default: CREATE_ORDER_OPERATION, maxlength: 40 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 128 },
    requestHash: { type: String, required: true, maxlength: 64 },
    responseBody: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true }
);

sharedAdminOrderCreateIdempotencySchema.index(
  { org: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);

module.exports = {
  CREATE_ORDER_OPERATION,
  SharedAdminOrderCreateIdempotency:
    mongoose.models.SharedAdminOrderCreateIdempotency ||
    mongoose.model("SharedAdminOrderCreateIdempotency", sharedAdminOrderCreateIdempotencySchema),
};