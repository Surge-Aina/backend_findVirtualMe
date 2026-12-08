const { isSharedAdminApiEnabled } = require("../sharedAdminApi");

describe("sharedAdminApi config", () => {
  const original = process.env.SHARED_ADMIN_API_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.SHARED_ADMIN_API_ENABLED;
    else process.env.SHARED_ADMIN_API_ENABLED = original;
  });

  it("is off by default", () => {
    delete process.env.SHARED_ADMIN_API_ENABLED;
    expect(isSharedAdminApiEnabled()).toBe(false);
    process.env.SHARED_ADMIN_API_ENABLED = "false";
    expect(isSharedAdminApiEnabled()).toBe(false);
  });

  it("is on when env is true", () => {
    process.env.SHARED_ADMIN_API_ENABLED = "true";
    expect(isSharedAdminApiEnabled()).toBe(true);
  });
});