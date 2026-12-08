const { memberDisplayName } = require("../accounts.service");

describe("memberDisplayName", () => {
  it("prefers first and last name over schema default displayName", () => {
    expect(
      memberDisplayName({
        displayName: "Default Display Name",
        firstName: "Jamie",
        lastName: "Crumb",
      })
    ).toBe("Jamie Crumb");
  });

  it("falls back to email-like username when names are empty", () => {
    expect(
      memberDisplayName({
        displayName: "Default Display Name",
        username: "demo@example.test",
      })
    ).toBe("demo@example.test");
  });
});