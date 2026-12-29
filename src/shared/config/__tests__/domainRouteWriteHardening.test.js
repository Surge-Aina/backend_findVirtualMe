const { isDomainRouteWriteHardeningEnabled } = require("../domainRouteWriteHardening");

describe("domainRouteWriteHardening flag", () => {
  const key = "FEATURE_DOMAIN_ROUTE_WRITE_HARDENING_ENABLED";
  const saved = process.env[key];

  afterEach(() => {
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  });

  it("is true only when FEATURE_DOMAIN_ROUTE_WRITE_HARDENING_ENABLED is exactly true", () => {
    delete process.env[key];
    expect(isDomainRouteWriteHardeningEnabled()).toBe(false);
    process.env[key] = "false";
    expect(isDomainRouteWriteHardeningEnabled()).toBe(false);
    process.env[key] = "TRUE";
    expect(isDomainRouteWriteHardeningEnabled()).toBe(false);
    process.env[key] = "true";
    expect(isDomainRouteWriteHardeningEnabled()).toBe(true);
  });
});