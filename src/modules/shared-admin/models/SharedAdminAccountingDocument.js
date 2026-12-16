const mongoose = require("mongoose");

const LINE_KINDS = ["receipt", "invoice", "credit_note"];
const CREDIT_REASONS = ["cancellation", "refund"];

const sharedAdminAccountingDocumentSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    kind: { type: String, enum: LINE_KINDS, required: true, index: true },
    creditReason: { type: String, enum: [...CREDIT_REASONS, null], default: null },
    sequence: { type: Number, required: true, min: 1 },
    number: { type: String, required: true, trim: true, maxlength: 40 },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "SharedAdminOrder", required: true, index: true },
    paymentId: { type: mongoose.Schema.Types.ObjectId, ref: "SharedAdminPayment", default: null },
    refundId: { type: mongoose.Schema.Types.ObjectId, default: null },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "SharedAdminAccountingDocument", default: null },
    occurredAt: { type: Date, required: true, index: true },
    issuedAt: { type: Date, required: true, index: true },
    issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    currency: { type: String, default: "USD", maxlength: 3 },
    amountCents: { type: Number, required: true, min: 0 },
    taxTotalCents: { type: Number, default: 0, min: 0 },
    lineItems: { type: [mongoose.Schema.Types.Mixed], default: [] },
    customerName: { type: String, default: "", maxlength: 200 },
    customerEmail: { type: String, default: "", maxlength: 320 },
    customerPhone: { type: String, default: "", maxlength: 40 },
    customerAddress: { type: mongoose.Schema.Types.Mixed, default: {} },
    invoiceTotalCents: { type: Number, default: null, min: 0 },
    idempotencyKey: { type: String, default: null, maxlength: 128 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

sharedAdminAccountingDocumentSchema.index({ org: 1, kind: 1, sequence: 1 }, { unique: true });
sharedAdminAccountingDocumentSchema.index({ org: 1, kind: 1, number: 1 }, { unique: true });
sharedAdminAccountingDocumentSchema.index({ org: 1, occurredAt: 1, _id: 1 });
sharedAdminAccountingDocumentSchema.index({ org: 1, issuedAt: 1, _id: 1 });
sharedAdminAccountingDocumentSchema.index(
  { org: 1, orderId: 1 },
  {
    unique: true,
    name: "org_1_orderId_1_credit_note_cancellation",
    partialFilterExpression: { kind: "credit_note", creditReason: "cancellation" },
  }
);
sharedAdminAccountingDocumentSchema.index(
  { org: 1, paymentId: 1 },
  { unique: true, partialFilterExpression: { kind: "receipt", paymentId: { $type: "objectId" } } }
);
sharedAdminAccountingDocumentSchema.index(
  { org: 1, orderId: 1 },
  {
    unique: true,
    name: "org_1_orderId_1_invoice",
    partialFilterExpression: { kind: "invoice" },
  }
);
sharedAdminAccountingDocumentSchema.index(
  { org: 1, refundId: 1 },
  { unique: true, partialFilterExpression: { kind: "credit_note", creditReason: "refund", refundId: { $type: "objectId" } } }
);

module.exports = {
  CREDIT_REASONS,
  SharedAdminAccountingDocument:
    mongoose.models.SharedAdminAccountingDocument ||
    mongoose.model("SharedAdminAccountingDocument", sharedAdminAccountingDocumentSchema),
};