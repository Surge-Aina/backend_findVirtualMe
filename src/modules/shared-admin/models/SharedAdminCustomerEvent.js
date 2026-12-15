const mongoose = require("mongoose");

const sharedAdminCustomerEventSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminCustomer",
      required: true,
      index: true,
    },
    eventType: {
      type: String,
      required: true,
      enum: ["customer.created", "customer.updated"],
    },
    payload: {
      customerEventId: { type: String, required: true },
      customerId: { type: String, required: true },
      status: { type: String, required: true },
      version: { type: Number, required: true },
      changedFields: { type: [String], default: [] },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

module.exports =
  mongoose.models.SharedAdminCustomerEvent ||
  mongoose.model("SharedAdminCustomerEvent", sharedAdminCustomerEventSchema);