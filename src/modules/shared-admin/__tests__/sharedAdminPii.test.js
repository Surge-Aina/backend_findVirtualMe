const { redactPiiForLog } = require("../sharedAdminPii");

describe("sharedAdminPii", () => {
  it("redacts pii fields for logs", () => {
    const redacted = redactPiiForLog({
      q: "jane@example.test",
      status: "pending",
      customerEmail: "jane@example.test",
      shippingAddress: { line1: "123 Main" },
    });
    expect(redacted.q).toBe("[redacted]");
    expect(redacted.customerEmail).toBe("[redacted]");
    expect(redacted.shippingAddress).toBe("[redacted]");
    expect(redacted.status).toBe("pending");
  });
});