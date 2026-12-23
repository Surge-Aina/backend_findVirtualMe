const { isSharedAdminAccountingV2Enabled } = require("../sharedAdminAccountingV2");

describe("sharedAdminAccountingV2 config", () => {
  const saved = {};

  beforeEach(() => {
    saved.accounting = process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;
    saved.v2 = process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED;
  });

  afterEach(() => {
    if (saved.accounting === undefined) delete process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = saved.accounting;
    if (saved.v2 === undefined) delete process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED;
    else process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = saved.v2;
  });

  it("is false when either gate is off", () => {
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "false";
    process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "true";
    expect(isSharedAdminAccountingV2Enabled()).toBe(false);

    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "false";
    expect(isSharedAdminAccountingV2Enabled()).toBe(false);
  });

  it("is true only when both flags are true", () => {
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_V2_ENABLED = "true";
    expect(isSharedAdminAccountingV2Enabled()).toBe(true);
  });
});