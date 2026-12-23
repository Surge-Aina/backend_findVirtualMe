const {
  filterEntriesByOrgDates,
  filterEntriesByCurrency,
  daysBetweenInclusive,
} = require("./accounting.ledger");

function chargeTaxByOrder(entries) {
  const map = new Map();
  for (const entry of entries) {
    if (entry.type === "charge") {
      map.set(entry.orderId, { amount: entry.amount, taxTotal: entry.taxTotal ?? 0 });
    }
  }
  return map;
}

function taxShareForEntry(entry, chargeByOrder) {
  const charge = chargeByOrder.get(entry.orderId);
  if (!charge || charge.amount <= 0) return 0;
  return Math.round((charge.taxTotal * entry.amount) / charge.amount);
}

function emptyTotals(currency) {
  return {
    currency,
    grossSales: 0,
    cancellations: 0,
    refunds: 0,
    netRevenue: 0,
    taxCollected: 0,
    received: 0,
    transactionCount: 0,
    fees: 0,
    payouts: 0,
  };
}

function aggregatePeriodTotals(entries, timezone, from, to, currencyFilter) {
  const chargeByOrder = chargeTaxByOrder(entries);
  let rows = filterEntriesByOrgDates(entries, timezone, from, to);
  rows = filterEntriesByCurrency(rows, currencyFilter);
  const byCurrency = new Map();

  for (const entry of rows) {
    if (!byCurrency.has(entry.currency)) {
      byCurrency.set(entry.currency, emptyTotals(entry.currency));
    }
    const row = byCurrency.get(entry.currency);
    row.transactionCount += 1;
    switch (entry.type) {
      case "charge":
        row.grossSales += entry.amount;
        row.taxCollected += entry.taxTotal ?? 0;
        break;
      case "cancellation":
        row.cancellations += entry.amount;
        row.taxCollected -= taxShareForEntry(entry, chargeByOrder);
        break;
      case "refund":
        row.refunds += entry.amount;
        row.taxCollected -= taxShareForEntry(entry, chargeByOrder);
        break;
      case "payment":
        row.received += entry.amount;
        break;
      case "payment_void":
        row.received -= entry.amount;
        break;
      default:
        break;
    }
  }

  for (const row of byCurrency.values()) {
    row.netRevenue = row.grossSales - row.cancellations - row.refunds;
  }

  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
}

function roundPercentDelta(amountDelta, previous) {
  if (previous === 0) return null;
  return Math.round((amountDelta / previous) * 10000) / 100;
}

function metricDelta(current, previous) {
  const amountDelta = current - previous;
  return {
    current,
    previous,
    amountDelta,
    percentDelta: roundPercentDelta(amountDelta, previous),
  };
}

function buildPreviousPeriodComparison(currentTotals, previousTotals) {
  const prevByCurrency = new Map(previousTotals.map((row) => [row.currency, row]));
  return currentTotals.map((row) => {
    const prev = prevByCurrency.get(row.currency) || emptyTotals(row.currency);
    return {
      ...row,
      delta: {
        grossSales: metricDelta(row.grossSales, prev.grossSales),
        cancellations: metricDelta(row.cancellations, prev.cancellations),
        refunds: metricDelta(row.refunds, prev.refunds),
        netRevenue: metricDelta(row.netRevenue, prev.netRevenue),
        taxCollected: metricDelta(row.taxCollected, prev.taxCollected),
        received: metricDelta(row.received, prev.received),
        transactionCount: metricDelta(row.transactionCount, prev.transactionCount),
      },
    };
  });
}

function taxTrackedForTotals(totals) {
  return totals.some((row) => row.taxCollected !== 0 || row.grossSales !== 0);
}

module.exports = {
  aggregatePeriodTotals,
  buildPreviousPeriodComparison,
  taxTrackedForTotals,
  daysBetweenInclusive,
};