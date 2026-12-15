const mongoose = require("mongoose");

const CREATE_OPERATION = "create_customer";

const sharedAdminCustomerIdempotencySchema = new mongoose.Schema(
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

sharedAdminCustomerIdempotencySchema.index(
  { org: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);

module.exports = {
  CREATE_OPERATION,
  SharedAdminCustomerIdempotency:
    mongoose.models.SharedAdminCustomerIdempotency ||
    mongoose.model("SharedAdminCustomerIdempotency", sharedAdminCustomerIdempotencySchema),
};