const { isSuperAdminUser } = require("../../modules/account-teams/superAdmin.service");

function parseAdminShellAccountIds(env = process.env) {
  const raw = String(env.ADMIN_SHELL_ACCOUNT_IDS || "");
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
  );
}

function isAdminShellEnabledForAccount(accountId, user, env = process.env) {
  if (isSuperAdminUser(user)) return true;
  if (!accountId) return false;
  return parseAdminShellAccountIds(env).has(String(accountId));
}

module.exports = {
  parseAdminShellAccountIds,
  isAdminShellEnabledForAccount,
};