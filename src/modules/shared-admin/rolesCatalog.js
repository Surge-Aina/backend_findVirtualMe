/** Built-in roles for shared-admin v0.1 (custom roles reserved; x-permissions read-only). */
const BUILTIN_ROLES = [
  {
    id: "account_admin",
    label: "Account admin",
    builtin: true,
    "x-permissions": [
      "org:read",
      "members:read",
      "members:write",
      "roles:read",
    ],
  },
  {
    id: "editor",
    label: "Editor",
    builtin: true,
    "x-permissions": ["org:read", "members:read", "roles:read", "content:write"],
  },
  {
    id: "viewer",
    label: "Viewer",
    builtin: true,
    "x-permissions": ["org:read", "members:read", "roles:read"],
  },
];

const ASSIGNABLE_ROLES = new Set(["account_admin", "editor", "viewer"]);

module.exports = {
  BUILTIN_ROLES,
  ASSIGNABLE_ROLES,
};