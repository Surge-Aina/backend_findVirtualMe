const mongoose = require("mongoose");

const sharedAdminCustomerSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    firstName: { type: String, trim: true, default: "", maxlength: 80 },
    duplicateOf: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "SharedAdminCustomer",
      default: null,
    },
    lastName: { type: String, trim: true, default: "", maxlength: 80 },
    email: { type: String, trim: true, lowercase: true, default: "", maxlength: 320 },
    normalizedEmail: { type: String, trim: true, lowercase: true, default: "", maxlength: 320 },
    phone: { type: String, trim: true, default: "", maxlength: 40 },
    phoneE164: { type: String, trim: true, default: "", maxlength: 20 },
    version: { type: Number, default: 1, min: 1 },
    company: { type: String, trim: true, default: "", maxlength: 120 },
    notes: { type: String, trim: true, default: "", maxlength: 4000 },
    status: { type: String, enum: ["active", "archived"], default: "active" },
  },
  { timestamps: true }
);

sharedAdminCustomerSchema.index({ org: 1, createdAt: -1, _id: -1 });
sharedAdminCustomerSchema.index(
  { org: 1, normalizedEmail: 1 },
  {
    unique: true,
    partialFilterExpression: {
      normalizedEmail: { $gt: "" },
      duplicateOf: null,
    },
  }
);
sharedAdminCustomerSchema.index(
  { org: 1, phoneE164: 1 },
  {
    unique: true,
    partialFilterExpression: {
      phoneE164: { $gt: "" },
      duplicateOf: null,
    },
  }
);

module.exports = mongoose.model("SharedAdminCustomer", sharedAdminCustomerSchema);