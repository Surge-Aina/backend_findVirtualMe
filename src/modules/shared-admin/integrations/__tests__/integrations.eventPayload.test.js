jest.mock("../integrationsEventBus", () => ({
  emitIntegrationEvent: jest.fn().mockResolvedValue(undefined),
}));

const { emitIntegrationEvent } = require("../integrationsEventBus");
const { orderTotalsForEvent } = require("../orderIntegrations");
const { emitPeriodLockIntegrationEvent } = require("../accountingIntegrations");

describe("integrations event payloads", () => {
  const savedIntegrations = process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
  const savedAccounting = process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = "true";
    process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = "true";
  });

  afterEach(() => {
    if (savedIntegrations === undefined) delete process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_INTEGRATIONS_MODULE_ENABLED = savedIntegrations;
    if (savedAccounting === undefined) delete process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED;
    else process.env.SHARED_ADMIN_ACCOUNTING_MODULE_ENABLED = savedAccounting;
  });
  it("maps order payment totals to OrderTotals field names", () => {
    const totals = orderTotalsForEvent({
      subtotalCents: 10000,
      discountCents: 250,
      taxCents: 500,
      shippingCents: 300,
      totalCents: 10500,
      paidTotalCents: 2000,
      refundedTotalCents: 0,
      refundableAmountCents: 8500,
    });
    expect(totals).toEqual({
      subtotal: 10000,
      discountTotal: 250,
      taxTotal: 500,
      shippingTotal: 300,
      total: 10500,
      paidTotal: 2000,
      refundedTotal: 0,
      refundableAmount: 8500,
    });
    expect(totals).not.toHaveProperty("subtotalCents");
    expect(totals).not.toHaveProperty("totalCents");
  });

  it("emits PeriodLockEvent without orgId in data", async () => {
    const orgId = "507f1f77bcf86cd799439011";
  const actorId = "507f1f77bcf86cd799439012";
    await emitPeriodLockIntegrationEvent(orgId, "period.closed", {
      closedThrough: "2026-01-31",
      previousClosedThrough: null,
      changedBy: actorId,
    });
    expect(emitIntegrationEvent).toHaveBeenCalledTimes(1);
    const [, eventType, data] = emitIntegrationEvent.mock.calls[0];
    expect(eventType).toBe("period.closed");
    expect(data.changedBy).toBe(actorId);
    expect(data.closedThrough).toBe("2026-01-31");
    expect(data).not.toHaveProperty("orgId");
  });
});