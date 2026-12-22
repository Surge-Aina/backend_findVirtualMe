const mongoose = require("mongoose");

const lineItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 200 },
    quantity: { type: Number, required: true, min: 0 },
    unitPriceCents: { type: Number, required: true, min: 0 },
    lineTotalCents: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const sharedAdminOrderSchema = new mongoose.Schema(
  {
    org: { type: mongoose.Schema.Types.ObjectId, ref: "Account", required: true, index: true },
    orderNumber: { type: String, required: true, trim: true, maxlength: 40 },
    status: {
      type: String,
      enum: ["draft", "open", "completed", "cancelled"],
      default: "draft",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: [
        "notPaid",
        "awaiting",
        "partiallyPaid",
        "paid",
        "partiallyRefunded",
        "refunded",
        "cancelled",
      ],
      default: "notPaid",
      index: true,
    },
    paidTotalCents: { type: Number, default: 0, min: 0 },
    refundedTotalCents: { type: Number, default: 0, min: 0 },
    refundableAmountCents: { type: Number, default: 0, min: 0 },
    legacyPaidBaselineCents: { type: Number, default: null, min: 0 },
    /** Sum of active ledger payments; kept in sync for atomic balance checks. */
    ledgerPaymentTotalCents: { type: Number, default: 0, min: 0 },
    /** Count of non-voided ledger payments; used for optimistic concurrency. */
    activePaymentCount: { type: Number, default: 0, min: 0 },
    /** Present on orders created with the payments ledger; omitted on pre-ledger completed orders. */
    paymentsLedgerVersion: { type: Number, min: 1 },
    currency: { type: String, default: "USD", maxlength: 3 },
    lineItems: { type: [lineItemSchema], default: [] },
    subtotalCents: { type: Number, required: true, min: 0 },
    discountCents: { type: Number, default: 0, min: 0 },
    taxCents: { type: Number, default: 0, min: 0 },
    shippingCents: { type: Number, default: 0, min: 0 },
    totalCents: { type: Number, required: true, min: 0 },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: "SharedAdminCustomer", default: null },
    customerFirstName: { type: String, default: "", trim: true, maxlength: 80 },
    customerLastName: { type: String, default: "", trim: true, maxlength: 80 },
    customerEmail: { type: String, default: "", trim: true, lowercase: true, maxlength: 320 },
    customerPhone: { type: String, default: "", trim: true, maxlength: 40 },
    shippingAddress: {
      line1: { type: String, default: "", trim: true, maxlength: 120 },
      line2: { type: String, default: "", trim: true, maxlength: 120 },
      city: { type: String, default: "", trim: true, maxlength: 80 },
      state: { type: String, default: "", trim: true, maxlength: 40 },
      postalCode: { type: String, default: "", trim: true, maxlength: 20 },
      country: { type: String, default: "", trim: true, maxlength: 2 },
    },
    searchTokens: { type: [String], default: [], index: true, select: false },
    completeIdempotencyKey: { type: String, default: null, maxlength: 128 },
    completeIdempotencyResponse: { type: mongoose.Schema.Types.Mixed, default: null },
    openedAt: { type: Date, default: null, index: true },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: "", trim: true, maxlength: 500 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: null },
    billedAt: { type: Date, default: null },
    orderTimestampsBackfillVersion: { type: Number, default: null },
    timestampsDerived: { type: Boolean, default: false },
  },
  { timestamps: true }
);

sharedAdminOrderSchema.index({ org: 1, orderNumber: 1 }, { unique: true });
sharedAdminOrderSchema.index({ org: 1, createdAt: -1 });
sharedAdminOrderSchema.index({ org: 1, openedAt: 1 });
sharedAdminOrderSchema.index({ org: 1, customerEmail: 1 });

function tokenizeCustomerSearch(doc) {
  const text = [
    doc.customerFirstName,
    doc.customerLastName,
    doc.customerEmail,
    doc.customerPhone,
  ]
    .map((v) => (v == null ? "" : String(v).trim().toLowerCase()))
    .filter(Boolean)
    .join(" ");
  if (!text) {
    doc.searchTokens = [];
    return;
  }
  doc.searchTokens = [...new Set(text.split(/\s+/).filter((t) => t.length >= 2))];
}

sharedAdminOrderSchema.pre("validate", function assignPaymentsLedgerVersion() {
  if (this.isNew && this.paymentsLedgerVersion == null) {
    this.paymentsLedgerVersion = 1;
  }
});

sharedAdminOrderSchema.pre("save", function assignSearchTokens() {
  tokenizeCustomerSearch(this);
});

sharedAdminOrderSchema.post("save", function linkCustomerAfterSave(doc, next) {
  const { linkOrderToCustomerFromIdentity } = require("../orderCustomerLinking");
  linkOrderToCustomerFromIdentity(doc.org, doc)
    .then(() => next())
    .catch(next);
});

module.exports =
  mongoose.models.SharedAdminOrder ||
  mongoose.model("SharedAdminOrder", sharedAdminOrderSchema);