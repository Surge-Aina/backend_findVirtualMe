/** UppointMe-style permission strings for shared-admin v0.1. */
const PERMISSION = {
  ORG_READ: "org:read",
  MEMBERS_READ: "members:read",
  MEMBERS_INVITE: "members:invite",
  MEMBERS_UPDATE_ROLE: "members:update_role",
  MEMBERS_REMOVE: "members:remove",
  ROLES_READ: "roles:read",
};

const ALL_ORG_PERMISSIONS = [
  PERMISSION.ORG_READ,
  PERMISSION.MEMBERS_READ,
  PERMISSION.MEMBERS_INVITE,
  PERMISSION.MEMBERS_UPDATE_ROLE,
  PERMISSION.MEMBERS_REMOVE,
  PERMISSION.ROLES_READ,
];

const READ_PERMISSIONS = [
  PERMISSION.ORG_READ,
  PERMISSION.MEMBERS_READ,
  PERMISSION.ROLES_READ,
];

const PERMISSIONS_BY_ROLE = {
  account_admin: [...ALL_ORG_PERMISSIONS],
  editor: [...READ_PERMISSIONS],
  viewer: [...READ_PERMISSIONS],
  super_admin: [...ALL_ORG_PERMISSIONS],
};

function permissionsForRole(role) {
  if (!role) return [];
  return PERMISSIONS_BY_ROLE[role] ? [...PERMISSIONS_BY_ROLE[role]] : [];
}

module.exports = {
  PERMISSION,
  ALL_ORG_PERMISSIONS,
  PERMISSIONS_BY_ROLE,
  permissionsForRole,
};