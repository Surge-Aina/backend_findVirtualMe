const {
  formatMigrationStartupError,
  startOrderPaymentsLedgerMigration,
} = require("../orderPaymentsLedgerStartup");

jest.mock("../orderPaymentsLedgerMigration", () => ({
  migrateOrderPaymentsLedger: jest.fn(),
}));

const { migrateOrderPaymentsLedger } = require("../orderPaymentsLedgerMigration");

describe("orderPaymentsLedgerStartup", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("logs only event and error metadata when migration rejects", async () => {
    const failure = new Error("boom with secret@example.test");
    failure.code = "MIGRATION_FAIL";
    migrateOrderPaymentsLedger.mockRejectedValue(failure);
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    startOrderPaymentsLedgerMigration();
    await Promise.resolve();
    await Promise.resolve();

    expect(migrateOrderPaymentsLedger).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(errorSpy.mock.calls[0][0]);
    expect(payload).toEqual({
      event: "shared_admin_order_payments_ledger_migration_failed",
      errorName: "Error",
      errorCode: "MIGRATION_FAIL",
    });
    expect(JSON.stringify(payload)).not.toMatch(/secret@example\.test/);
    errorSpy.mockRestore();
  });

  it("formatMigrationStartupError omits message and stack", () => {
    const err = new Error("detail");
    err.code = 42;
    expect(formatMigrationStartupError(err)).toEqual({
      event: "shared_admin_order_payments_ledger_migration_failed",
      errorName: "Error",
      errorCode: 42,
    });
  });
});