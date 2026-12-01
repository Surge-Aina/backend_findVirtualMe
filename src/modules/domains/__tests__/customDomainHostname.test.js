const { validateCustomDomainHostname } = require("../customDomainHostname");

describe("validateCustomDomainHostname", () => {
  it("accepts a normalized FQDN", () => {
    expect(validateCustomDomainHostname("  Example.COM. ")).toEqual({
      ok: true,
      hostname: "example.com",
    });
    expect(validateCustomDomainHostname("shop.brand.co.uk")).toEqual({
      ok: true,
      hostname: "shop.brand.co.uk",
    });
  });

  it("rejects wildcards, IPs, URLs, paths, ports, and userinfo", () => {
    const bad = [
      "*.example.com",
      "203.0.113.1",
      "https://example.com",
      "example.com/path",
      "example.com:443",
      "user@example.com",
      "example",
      "host..bad.com",
    ];
    for (const input of bad) {
      const result = validateCustomDomainHostname(input);
      expect(result.ok).toBe(false);
    }
  });

  it("rejects platform and hosting provider hosts", () => {
    const blocked = [
      "findvirtual.me",
      "customer.findvirtual.me",
      "findvirtualme.com",
      "www.findvirtualme.com",
      "app.up.railway.app",
      "preview.surge-ainas-projects.vercel.app",
    ];
    for (const host of blocked) {
      expect(validateCustomDomainHostname(host).ok).toBe(false);
    }
  });
});