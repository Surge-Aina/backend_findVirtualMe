const mongoose = require("mongoose");

const sharedAdminCustomerIdentityLockSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    lockKey: { type: String, required: true, maxlength: 360 },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminCustomer",
      required: true,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sharedAdminCustomerIdentityLockSchema.index({ org: 1, lockKey: 1 }, { unique: true });

module.exports =
  mongoose.models.SharedAdminCustomerIdentityLock ||
  mongoose.model("SharedAdminCustomerIdentityLock", sharedAdminCustomerIdentityLockSchema);