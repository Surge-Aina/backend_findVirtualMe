const mongoose = require("mongoose");

const CREATE_ORDER_OPERATION = "order_create";

const sharedAdminOrderCreateIdempotencySchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true },
    operation: { type: String, required: true, default: CREATE_ORDER_OPERATION, maxlength: 40 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 255 },
    requestHash: { type: String, required: true, maxlength: 64 },
    status: {
      type: String,
      enum: ["pending", "completed"],
      default: "pending",
    },
    responseBody: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

sharedAdminOrderCreateIdempotencySchema.index(
  { org: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);
sharedAdminOrderCreateIdempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = {
  CREATE_ORDER_OPERATION,
  SharedAdminOrderCreateIdempotency:
    mongoose.models.SharedAdminOrderCreateIdempotency ||
    mongoose.model("SharedAdminOrderCreateIdempotency", sharedAdminOrderCreateIdempotencySchema),
};