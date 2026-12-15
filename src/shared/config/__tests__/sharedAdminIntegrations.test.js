const { isSharedAdminIntegrationsModuleEnabled } = require("../sharedAdminIntegrations");

describe("sharedAdminIntegrations config", () => {
  const original = process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = original;
  });

  it("is off unless explicitly enabled", () => {
    delete process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
    expect(isSharedAdminIntegrationsModuleEnabled()).toBe(false);
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "true";
    expect(isSharedAdminIntegrationsModuleEnabled()).toBe(true);
  });
});