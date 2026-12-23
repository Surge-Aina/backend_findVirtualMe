const {
  parsePeriodSummaryQuery,
  parseExportCsvV2Query,
} = require("../accountingV2Query");

describe("accountingV2Query calendar dates", () => {
  const badDates = ["2026-02-31", "2026-02-29", "2026-13-01", "2026-00-10"];

  it.each(badDates)("rejects impossible date %s", (date) => {
    for (const parser of [parsePeriodSummaryQuery, parseExportCsvV2Query]) {
      for (const query of [
        { from: date, to: "2026-06-07" },
        { from: "2026-06-01", to: date },
      ]) {
        try {
          parser(query);
          throw new Error("expected invalid_query");
        } catch (err) {
          expect(err.code).toBe("invalid_query");
        }
      }
    }
  });

  it("accepts leap day 2024-02-29", () => {
    expect(parsePeriodSummaryQuery({ from: "2024-02-29", to: "2024-03-01" })).toEqual({
      from: "2024-02-29",
      to: "2024-03-01",
      compare: null,
    });
    expect(parseExportCsvV2Query({ from: "2024-02-29", to: "2024-03-01" })).toEqual({
      from: "2024-02-29",
      to: "2024-03-01",
    });
  });
});