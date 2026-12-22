const {
  PERMISSION,
  AGREED_USERS_ROLES_PERMISSIONS,
  INTEGRATIONS_PERMISSIONS,
  ALL_ORG_PERMISSIONS,
  permissionsForRole,
} = require("../permissionsCatalog");
const { BUILTIN_ROLES } = require("../rolesCatalog");

describe("permissionsCatalog", () => {
  it("defines UppointMe-style permission strings", () => {
    expect(ALL_ORG_PERMISSIONS).toEqual(
      expect.arrayContaining([
        "org:read",
        "members:read",
        "members:invite",
        "members:update_role",
        "members:remove",
        "members:audit",
        "roles:read",
      ])
    );
    expect(ALL_ORG_PERMISSIONS).toEqual(
      expect.arrayContaining([...AGREED_USERS_ROLES_PERMISSIONS, ...INTEGRATIONS_PERMISSIONS])
    );
    expect(ALL_ORG_PERMISSIONS).toHaveLength(34);
    expect(ALL_ORG_PERMISSIONS).toEqual(
      expect.arrayContaining([
        "org:update",
        "invites:read",
        "invites:revoke",
        "orders:read",
        "orders:create",
        "orders:update",
        "orders:cancel",
        "orders:refund",
        "orders:delete",
        "customers:read",
        "customers:create",
        "customers:update",
        "customers:delete",
        "accounting:read",
        "accounting:issue",
        "accounting:export",
        "accounting:close",
      ])
    );
  });

  it("grants all org permissions to account_admin and read set to editor/viewer", () => {
    expect(permissionsForRole("account_admin")).toEqual(ALL_ORG_PERMISSIONS);
    expect(permissionsForRole("account_admin")).toContain("orders:delete");
    expect(permissionsForRole("editor")).not.toContain("orders:delete");
    expect(permissionsForRole("super_admin")).not.toContain("orders:delete");
    expect(permissionsForRole("editor")).toEqual(expect.arrayContaining([
      PERMISSION.ORDERS_CREATE,
      PERMISSION.ORDERS_UPDATE,
      PERMISSION.CUSTOMERS_CREATE,
      PERMISSION.CUSTOMERS_UPDATE,
      PERMISSION.ACCOUNTING_READ,
      PERMISSION.ACCOUNTING_ISSUE,
      PERMISSION.INTEGRATIONS_WRITE,
      PERMISSION.PARTNER_KEYS_WRITE,
      PERMISSION.WEBHOOKS_WRITE,
    ]));
    expect(permissionsForRole("editor")).not.toContain(PERMISSION.INTEGRATIONS_DELETE);
    expect(permissionsForRole("editor")).toHaveLength(18);
    expect(permissionsForRole("viewer")).toEqual([
      PERMISSION.ORG_READ,
      PERMISSION.MEMBERS_READ,
      PERMISSION.ROLES_READ,
      PERMISSION.ORDERS_READ,
      PERMISSION.CUSTOMERS_READ,
      PERMISSION.INTEGRATIONS_READ,
      PERMISSION.PARTNER_KEYS_READ,
      PERMISSION.WEBHOOKS_READ,
      PERMISSION.EVENTS_READ,
    ]);
    expect(permissionsForRole("viewer")).not.toContain(PERMISSION.ACCOUNTING_READ);
  });

  it("maps built-in roles to matching x-permissions in the catalog", () => {
    const admin = BUILTIN_ROLES.find((r) => r.id === "account_admin");
    expect(admin["x-permissions"]).toEqual(ALL_ORG_PERMISSIONS);
    expect(admin["x-permissions"]).toContain(PERMISSION.MEMBERS_AUDIT);
    const viewer = BUILTIN_ROLES.find((r) => r.id === "viewer");
    expect(viewer["x-permissions"]).not.toContain(PERMISSION.MEMBERS_INVITE);
    expect(viewer["x-permissions"]).not.toContain(PERMISSION.MEMBERS_AUDIT);
  });
});