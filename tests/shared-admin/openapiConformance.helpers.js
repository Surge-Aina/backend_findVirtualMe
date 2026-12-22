const path = require("path");
const Ajv = require("ajv");
const addFormats = require("ajv-formats");

const CONTRACTS_ROOT = path.join(
  __dirname,
  "../../src/modules/shared-admin/contracts/uppointme-shared-admin"
);

const parserCache = new Map();

async function loadDereferencedSpec(moduleName) {
  if (parserCache.has(moduleName)) return parserCache.get(moduleName);
  const SwaggerParser = require("@apidevtools/swagger-parser");
  const specPath = path.join(CONTRACTS_ROOT, moduleName, "openapi.yaml");
  const api = await SwaggerParser.dereference(specPath);
  parserCache.set(moduleName, api);
  return api;
}

function createAjv() {
  const ajv = new Ajv({
    allErrors: true,
    strict: false,
    validateSchema: false,
  });
  addFormats(ajv);
  return ajv;
}

function jsonResponseSchema(api, openApiPath, method, status = "200") {
  const op = api.paths?.[openApiPath]?.[method.toLowerCase()];
  if (!op) {
    throw new Error(`Missing operation ${method.toUpperCase()} ${openApiPath}`);
  }
  const schema = op.responses?.[String(status)]?.content?.["application/json"]?.schema;
  if (!schema) {
    throw new Error(`No JSON schema for ${method.toUpperCase()} ${openApiPath} ${status}`);
  }
  return schema;
}

function validateAgainstSchema(ajv, schema, data, label) {
  const validate = ajv.compile(schema);
  const ok = validate(data);
  if (!ok) {
    const detail = validate.errors
      ?.map((e) => `${e.instancePath || "/"} ${e.message}`)
      .join("; ");
    throw new Error(`${label}: ${detail}`);
  }
}

function normalizeRolesForContract(body) {
  return {
    items: (body.items || []).map((role) => ({
      id: role.id,
      label: role.label,
      builtin: role.builtin,
      assignable: role.assignable ?? true,
      permissions: role.permissions || role["x-permissions"] || [],
      ...(role.description ? { description: role.description } : {}),
    })),
  };
}

function normalizeOrderTotals(totals = {}) {
  const pick = (plain, cents) => {
    if (plain != null) return plain;
    if (cents != null) return cents;
    return 0;
  };
  return {
    subtotal: pick(totals.subtotal, totals.subtotalCents),
    discountTotal: pick(totals.discountTotal, totals.discountCents),
    taxTotal: pick(totals.taxTotal, totals.taxCents),
    shippingTotal: pick(totals.shippingTotal, totals.shippingCents),
    total: pick(totals.total, totals.totalCents),
    paidTotal: pick(totals.paidTotal, totals.paidTotalCents),
    refundedTotal: pick(totals.refundedTotal, totals.refundedTotalCents),
    refundableAmount: pick(totals.refundableAmount, totals.refundableAmountCents),
  };
}

function normalizeOrderSummary(order) {
  if (!order || typeof order !== "object") return order;
  const out = { ...order };
  if (out.number == null && out.orderNumber != null) {
    out.number = String(out.orderNumber);
  }
  delete out.orderNumber;
  delete out.subtotalCents;
  delete out.discountCents;
  delete out.taxCents;
  delete out.shippingCents;
  delete out.totalCents;
  delete out.paidTotal;
  delete out.refundedTotal;
  delete out.refundableAmount;
  delete out.customerId;
  const lineItems = out.lineItems;
  if (out.totals) {
    out.totals = normalizeOrderTotals(out.totals);
  }
  if (out.fulfillmentStatus == null) {
    out.fulfillmentStatus = "notFulfilled";
  }
  if (out.itemCount == null && Array.isArray(lineItems)) {
    out.itemCount = lineItems.length;
  }
  if (out.version == null) {
    out.version = 1;
  }
  delete out.lineItems;
  delete out.notes;
  delete out.openedAt;
  delete out.cancelledAt;
  delete out.cancelReason;
  delete out.shippingAddress;
  delete out.metadata;
  delete out.customerFirstName;
  delete out.customerLastName;
  delete out.customerEmail;
  delete out.customerPhone;
  return out;
}

function normalizeOrderListBody(body) {
  return {
    ...body,
    items: (body.items || []).map(normalizeOrderSummary),
  };
}

function pickCustomerSummaryFields(customer) {
  return {
    id: customer.id,
    status: customer.status,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    tags: customer.tags ?? [],
    orderCount: customer.orderCount ?? 0,
    lastOrderAt: customer.lastOrderAt ?? null,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
    archivedAt: customer.archivedAt ?? null,
    version: customer.version,
  };
}

module.exports = {
  CONTRACTS_ROOT,
  loadDereferencedSpec,
  createAjv,
  jsonResponseSchema,
  validateAgainstSchema,
  normalizeRolesForContract,
  normalizeOrderListBody,
  normalizeOrderSummary,
  pickCustomerSummaryFields,
};