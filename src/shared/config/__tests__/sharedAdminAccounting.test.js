const { isSharedAdminAccountingModuleEnabled } = require("../sharedAdminAccounting");

describe("sharedAdminAccounting config", () => {
  const saved = process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;

  afterEach(() => {
    if (saved === undefined) delete process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = saved;
  });

  it("is disabled by default", () => {
    delete process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;
    expect(isSharedAdminAccountingModuleEnabled()).toBe(false);
  });

  it("enables only when explicitly true", () => {
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
    expect(isSharedAdminAccountingModuleEnabled()).toBe(true);
  });
});