function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatAddress(addr) {
  if (!addr || typeof addr !== "object") return null;
  return {
    line1: addr.line1 || "",
    line2: addr.line2 || "",
    city: addr.city || "",
    region: addr.state || addr.region || "",
    postalCode: addr.postalCode || "",
    country: addr.country || "",
  };
}

function formatDocumentLines(lineItems = []) {
  return lineItems.map((item) => ({
    title: item.name || "",
    quantity: item.quantity ?? 0,
    unitPrice: item.unitPriceCents ?? 0,
    total: item.lineTotalCents ?? 0,
  }));
}

function formatDocumentTotals(order) {
  const subtotal = order.subtotalCents ?? 0;
  const tax = order.taxCents ?? 0;
  const total = order.totalCents ?? 0;
  return {
    subtotal,
    discountTotal: 0,
    taxTotal: tax,
    shippingTotal: 0,
    total,
  };
}

function formatAccountingDocument(doc, context = {}) {
  const { order, payment, invoice, orgId, voided = false, paymentVoidedAt = null } = context;
  const customer = doc.customerName
    ? {
        customerId: order?.customerId ? String(order.customerId) : null,
        name: doc.customerName,
        email: doc.customerEmail || "",
        phone: doc.customerPhone || "",
      }
    : null;
  const printPath = `/orgs/${orgId}/accounting/documents/${doc._id}/print`;
  return {
    id: String(doc._id),
    kind: doc.kind,
    number: doc.number,
    sequence: doc.sequence,
    orderId: String(doc.orderId),
    orderNumber: order?.orderNumber || "",
    issuedAt: doc.issuedAt,
    currency: doc.currency,
    amount: doc.amountCents,
    customer,
    address: formatAddress(doc.customerAddress),
    lines: formatDocumentLines(doc.lineItems),
    totals: formatDocumentTotals(order || { subtotalCents: 0, taxCents: doc.taxTotalCents, totalCents: doc.amountCents }),
    payments:
      doc.kind === "receipt" && payment
        ? [
            {
              paymentId: String(payment._id),
              method: payment.method,
              amount: payment.amount,
              paidAt: payment.createdAt,
            },
          ]
        : [],
    paymentId: doc.paymentId ? String(doc.paymentId) : null,
    refundId: doc.refundId ? String(doc.refundId) : null,
    invoiceId: doc.invoiceId ? String(doc.invoiceId) : null,
    invoiceNumber: invoice?.number || null,
    creditReason: doc.creditReason || null,
    voided,
    paymentVoidedAt,
    printPath,
  };
}

function renderPrintableHtml(document) {
  const lines = document.lines
    .map(
      (line) =>
        `<tr><td>${escapeHtml(line.title)}</td><td>${line.quantity}</td><td>${line.unitPrice}</td><td>${line.total}</td></tr>`
    )
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(
    document.number
  )}</title><style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:.4rem}</style></head><body><h1>${escapeHtml(
    document.number
  )}</h1><p>Order ${escapeHtml(document.orderNumber)} · ${escapeHtml(document.kind)}</p><table><thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Total</th></tr></thead><tbody>${lines}</tbody></table><p>Total: ${document.amount} ${escapeHtml(
    document.currency
  )}</p></body></html>`;
}

module.exports = {
  formatAccountingDocument,
  renderPrintableHtml,
};