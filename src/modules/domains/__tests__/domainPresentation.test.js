const { presentationForStoredDomain } = require("../domainPresentation");

describe("presentationForStoredDomain", () => {
  const original = process.env.DOMAIN_PROVIDER;

  afterEach(() => {
    if (original === undefined) delete process.env.DOMAIN_PROVIDER;
    else process.env.DOMAIN_PROVIDER = original;
    jest.resetModules();
  });

  it("defaults legacy domains to vercel even when DOMAIN_PROVIDER is cloudflare", () => {
    process.env.DOMAIN_PROVIDER = "cloudflare";
    jest.resetModules();
    const { presentationForStoredDomain: present } = require("../domainPresentation");
    const out = present({ domain: "example.com", status: "pending" });
    expect(out.provider).toBe("vercel");
    expect(out.hostingProvider).toBeUndefined();
    expect(out.dnsRecords).toBeUndefined();
  });

  it("exposes stored records and instructions", () => {
    const out = presentationForStoredDomain({
      domain: "shop.example.com",
      hostingProvider: "cloudflare",
      dnsRecords: [{ type: "CNAME", host: "www.shop.example.com", value: "customers.findvirtual.me" }],
      dnsInstructions: { dns: "Configure the DNS records listed in records[]" },
      apexGuidance: { redirectWwwTo: "www.shop.example.com" },
    });
    expect(out.provider).toBe("cloudflare");
    expect(out.records).toHaveLength(1);
    expect(out.instructions.dns).toMatch(/records/);
    expect(out.apexGuidance.redirectWwwTo).toBe("www.shop.example.com");
  });
});