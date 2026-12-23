/**
 * Documented contract drift between FindVirtualMe shared-admin and uppointme/shared-admin @ 2685333a.
 * The OpenAPI conformance suite MUST NOT grow new entries without an explicit product decision.
 * Any response shape mismatch outside these rules fails CI.
 */

/** @typedef {{ method: string, path: string, reason: string }} UnbuiltRoute */

/** Routes defined in the vendored spec that FVM does not implement yet. */
const UNBUILT_ROUTES = /** @type {UnbuiltRoute[]} */ ([
  {
    method: "get",
    path: "/orgs/{orgId}/orders/{orderId}/refunds",
    reason: "Order refunds list (orders:read) — unbuilt pending Om decision.",
  },
  {
    method: "post",
    path: "/orgs/{orgId}/orders/{orderId}/refunds",
    reason: "Record refund (orders:refund) — unbuilt pending Om decision.",
  },
  {
    method: "get",
    path: "/orgs/{orgId}/overview",
    reason: "Overview dashboard module — unbuilt; module off by default.",
  },
  {
    method: "post",
    path: "/orgs/{orgId}/search",
    reason: "Global search (POST) — unbuilt; module off by default.",
  },
]);

/**
 * Orders: FVM exposes legacy `orderNumber`, `*Cents` fields and nested totals with both naming
 * conventions. The contract uses `number` and plain `Money` fields on `totals` / line items.
 */
const ORDERS_FIELD_NAMING = {
  id: "orders-field-naming",
  description:
    "Map FVM order JSON to contract names before validation (`orderNumber`→`number`, strip `*Cents`, align `totals`).",
};

/**
 * Roles: FVM listRoles returns `x-permissions` on built-in roles; contract Role schema expects
 * `permissions` and `assignable`.
 */
const ROLES_FIELD_NAMING = {
  id: "roles-field-naming",
  description:
    "Map `x-permissions`→`permissions` and set `assignable: true` for built-in roles before validation.",
};

/**
 * Customers: detail totals use `orderTotalsByCurrency` with `totalCents` until totals contract is adopted.
 */
const CUSTOMERS_TOTALS = {
  id: "customers-totals-shape",
  description:
    "Customer detail still returns `orderTotalsByCurrency` (legacy) instead of `totals` / `lifetimeSpendByCurrency`.",
};

/**
 * Customers: list responses retain `firstName`, `lastName`, `company`, `notes` for the business-admin UI.
 */
const CUSTOMERS_LEGACY_UI_FIELDS = {
  id: "customers-legacy-ui-fields",
  description:
    "Extra legacy fields on customer JSON for FVM UI (`firstName`, `lastName`, `company`, `notes`).",
};

module.exports = {
  UNBUILT_ROUTES,
  ORDERS_FIELD_NAMING,
  ROLES_FIELD_NAMING,
  CUSTOMERS_TOTALS,
  CUSTOMERS_LEGACY_UI_FIELDS,
  allDocumentedDriftIds: [
    ORDERS_FIELD_NAMING.id,
    ROLES_FIELD_NAMING.id,
    CUSTOMERS_TOTALS.id,
    CUSTOMERS_LEGACY_UI_FIELDS.id,
    ...UNBUILT_ROUTES.map((r) => `unbuilt:${r.method.toUpperCase()} ${r.path}`),
  ],
};