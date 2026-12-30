const { mergeUserDnsRecords } = require("../domainRouteDnsMerge");

describe("mergeUserDnsRecords", () => {
  it("preserves CNAME rows and merges TXT verification entries", () => {
    const merged = mergeUserDnsRecords(
      [
        { type: "CNAME", host: "www.shop.example.test", value: "customers.findvirtual.me" },
        { type: "TXT", host: "_old", value: "stale" },
      ],
      [{ type: "TXT", name: "_cf", value: "token" }]
    );

    expect(merged).toEqual([
      { type: "CNAME", host: "www.shop.example.test", value: "customers.findvirtual.me" },
      { type: "TXT", host: "_old", value: "stale" },
      { type: "TXT", host: "_cf", value: "token" },
    ]);
  });

  it("dedupes by type, host, and value", () => {
    const merged = mergeUserDnsRecords(
      [{ type: "TXT", host: "_cf", value: "token" }],
      [{ type: "TXT", host: "_cf", value: "token" }]
    );
    expect(merged).toHaveLength(1);
  });
});