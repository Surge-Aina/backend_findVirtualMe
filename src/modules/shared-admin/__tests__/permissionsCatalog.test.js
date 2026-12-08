const {
  PERMISSION,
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
        "roles:read",
      ])
    );
    expect(ALL_ORG_PERMISSIONS).toHaveLength(9);
    expect(ALL_ORG_PERMISSIONS).toEqual(
      expect.arrayContaining(["org:update", "invites:read", "invites:revoke"])
    );
  });

  it("grants all org permissions to account_admin and read set to editor/viewer", () => {
    expect(permissionsForRole("account_admin")).toEqual(ALL_ORG_PERMISSIONS);
    expect(permissionsForRole("editor")).toEqual([
      PERMISSION.ORG_READ,
      PERMISSION.MEMBERS_READ,
      PERMISSION.ROLES_READ,
    ]);
    expect(permissionsForRole("viewer")).toEqual(permissionsForRole("editor"));
  });

  it("maps built-in roles to matching x-permissions in the catalog", () => {
    const admin = BUILTIN_ROLES.find((r) => r.id === "account_admin");
    expect(admin["x-permissions"]).toEqual(ALL_ORG_PERMISSIONS);
    const viewer = BUILTIN_ROLES.find((r) => r.id === "viewer");
    expect(viewer["x-permissions"]).not.toContain(PERMISSION.MEMBERS_INVITE);
  });
});