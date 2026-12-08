const {
  parseAdminShellAccountIds,
  isAdminShellEnabledForAccount,
} = require("../adminShell");

describe("adminShell config", () => {
  const accountId = "507f1f77bcf86cd799439099";

  it("parses comma-separated account ids", () => {
    const ids = parseAdminShellAccountIds({
      ADMIN_SHELL_ACCOUNT_IDS: ` ${accountId}, 608f1f77bcf86cd799439088 ,,`,
    });
    expect(ids.has(accountId)).toBe(true);
    expect(ids.has("608f1f77bcf86cd799439088")).toBe(true);
    expect(ids.size).toBe(2);
  });

  it("defaults to no allow-listed accounts", () => {
    expect(parseAdminShellAccountIds({ ADMIN_SHELL_ACCOUNT_IDS: "" }).size).toBe(0);
    expect(
      isAdminShellEnabledForAccount(accountId, { role: "customer" }, {
        ADMIN_SHELL_ACCOUNT_IDS: "",
      })
    ).toBe(false);
  });

  it("enables shell only for allow-listed account ids", () => {
    const env = { ADMIN_SHELL_ACCOUNT_IDS: accountId };
    expect(
      isAdminShellEnabledForAccount(accountId, { role: "customer" }, env)
    ).toBe(true);
    expect(
      isAdminShellEnabledForAccount("other", { role: "customer" }, env)
    ).toBe(false);
    expect(
      isAdminShellEnabledForAccount("other", { role: "super_admin" }, env)
    ).toBe(false);
    expect(
      isAdminShellEnabledForAccount(accountId, { role: "super_admin" }, env)
    ).toBe(true);
  });
});