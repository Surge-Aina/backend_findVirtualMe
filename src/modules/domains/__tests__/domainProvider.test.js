describe("domain provider selection", () => {
  const original = process.env.DOMAIN_PROVIDER;

  afterEach(() => {
    if (original === undefined) delete process.env.DOMAIN_PROVIDER;
    else process.env.DOMAIN_PROVIDER = original;
    jest.resetModules();
  });

  it("defaults to vercel when DOMAIN_PROVIDER is unset", () => {
    delete process.env.DOMAIN_PROVIDER;
    jest.resetModules();
    const { getHostingDomainProvider } = require("../domainProvider");
    expect(getHostingDomainProvider().name).toBe("vercel");
  });

  it("selects cloudflare when DOMAIN_PROVIDER=cloudflare", () => {
    process.env.DOMAIN_PROVIDER = "cloudflare";
    process.env.CLOUDFLARE_API_TOKEN = "token";
    process.env.CLOUDFLARE_ZONE_ID = "zone";
    process.env.CF_SAAS_FALLBACK_ORIGIN = "app.findvirtual.me";
    jest.resetModules();
    const { getHostingDomainProvider } = require("../domainProvider");
    expect(getHostingDomainProvider().name).toBe("cloudflare");
  });
});