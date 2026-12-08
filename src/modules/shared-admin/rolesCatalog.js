const { PERMISSIONS_BY_ROLE } = require("./permissionsCatalog");

/** Built-in roles for shared-admin v0.1 (custom roles reserved). */
const BUILTIN_ROLES = [
  {
    id: "account_admin",
    label: "Account admin",
    builtin: true,
    "x-permissions": [...PERMISSIONS_BY_ROLE.account_admin],
  },
  {
    id: "editor",
    label: "Editor",
    builtin: true,
    "x-permissions": [...PERMISSIONS_BY_ROLE.editor],
  },
  {
    id: "viewer",
    label: "Viewer",
    builtin: true,
    "x-permissions": [...PERMISSIONS_BY_ROLE.viewer],
  },
];

const ASSIGNABLE_ROLES = new Set(["account_admin", "editor", "viewer"]);

module.exports = {
  BUILTIN_ROLES,
  ASSIGNABLE_ROLES,
};