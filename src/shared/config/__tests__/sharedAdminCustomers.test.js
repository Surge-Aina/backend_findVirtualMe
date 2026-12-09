const { isSharedAdminCustomersModuleEnabled } = require("../sharedAdminCustomers");

describe("sharedAdminCustomers config", () => {
  const original = process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = original;
  });

  it("is disabled by default", () => {
    delete process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED;
    expect(isSharedAdminCustomersModuleEnabled()).toBe(false);
  });

  it("enables only when explicitly true", () => {
    process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = "true";
    expect(isSharedAdminCustomersModuleEnabled()).toBe(true);
    process.env.SHARED_ADMIN_CUSTOMERS_MODULE_ENABLED = "false";
    expect(isSharedAdminCustomersModuleEnabled()).toBe(false);
  });
});