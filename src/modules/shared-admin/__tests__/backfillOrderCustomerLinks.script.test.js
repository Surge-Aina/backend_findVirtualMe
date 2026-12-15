describe("backfillOrderCustomerLinks script", () => {
  it("loads without syntax errors", () => {
    expect(() => require("../../../../scripts/backfillOrderCustomerLinks")).not.toThrow();
  });
});