const globalFetch = global.fetch;

describe("cloudflare.service", () => {
  let cloudflareService;

  beforeEach(() => {
    jest.resetModules();
    global.fetch = jest.fn();
    process.env.DOMAIN_PROVIDER = "cloudflare";
    process.env.CLOUDFLARE_API_TOKEN = "cf-token";
    process.env.CLOUDFLARE_ZONE_ID = "zone123";
    process.env.CF_SAAS_FALLBACK_ORIGIN = "app.findvirtual.me";
    process.env.CF_SAAS_CUSTOMER_CNAME_TARGET = "customers.findvirtual.me";
    cloudflareService = require("../cloudflare.service");
  });

  afterEach(() => {
    global.fetch = globalFetch;
  });

  const hostnameResult = (hostname) => ({
    id: "ch_1",
    hostname,
    status: "pending",
    ssl: {
      status: "pending_validation",
      validation_records: [
        { txt_name: `_acme.${hostname}`, txt_value: "validation-token" },
      ],
    },
    ownership_verification: {
      type: "txt",
      name: `_cf.${hostname}`,
      value: "ownership-token",
    },
  });

  it("returns customer CNAME and TXT validation records on add", async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        result: hostnameResult("www.example.com"),
      }),
    });
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        result: hostnameResult("example.com"),
      }),
    });

    const result = await cloudflareService.addDomain("example.com");
    expect(result.provider).toBe("cloudflare");
    expect(result.verified).toBe(false);
    expect(result.records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "CNAME",
          host: "www.example.com",
          value: "customers.findvirtual.me",
        }),
        expect.objectContaining({ type: "TXT" }),
      ])
    );
    expect(result.apexGuidance.redirectWwwTo).toBe("www.example.com");
    expect(String(global.fetch.mock.calls[0][1].headers.Authorization)).toBe("Bearer cf-token");
  });

  it("maps active status on verify", async () => {
    global.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        result: [
          {
            id: "ch_1",
            hostname: "shop.acme.io",
            status: "active",
            ssl: { status: "active" },
          },
        ],
      }),
    });

    const verified = await cloudflareService.verifyDomain("shop.acme.io");
    expect(verified.verified).toBe(true);
    expect(verified.status).toBe("active");
  });

  it("deletes custom hostnames", async () => {
    global.fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          result: [{ id: "ch_1", hostname: "shop.acme.io" }],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, result: { id: "ch_1" } }),
      });

    const removed = await cloudflareService.removeDomain("shop.acme.io");
    expect(removed.success).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining("/custom_hostnames/ch_1"),
      expect.objectContaining({ method: "DELETE" })
    );
  });
});