import { describe, expect, it } from "vitest";
import { dayKeyLabel, runningMoneyTotals } from "./money-running-totals";

describe("runningMoneyTotals", () => {
  it("adds each day onto the totals so far", () => {
    const out = runningMoneyTotals([
      { d: "2026-12-01", cash: 100, revenue: 500 },
      { d: "2026-12-02", cash: 0, revenue: 0 },
      { d: "2026-12-03", cash: 250, revenue: 300 },
    ]);
    expect(out.map((p) => [p.cashToDate, p.revenueToDate])).toEqual([
      [100, 500],
      [100, 500],
      [350, 800],
    ]);
    expect(out[2]).toMatchObject({ cash: 250, revenue: 300 });
  });

  it("keeps the given order across New Year", () => {
    const out = runningMoneyTotals([
      { d: "12-31", cash: 1, revenue: 10 },
      { d: "01-01", cash: 2, revenue: 20 },
    ]);
    expect(out.map((p) => p.d)).toEqual(["12-31", "01-01"]);
    expect(out[1].cashToDate).toBe(3);
    expect(out[1].revenueToDate).toBe(30);
  });

  it("counts a non-finite day as zero", () => {
    const out = runningMoneyTotals([
      { d: "2026-12-01", cash: Number.NaN, revenue: 40 },
      { d: "2026-12-02", cash: 5, revenue: Number.POSITIVE_INFINITY },
    ]);
    expect(out[1]).toMatchObject({ cashToDate: 5, revenueToDate: 40, cash: 5, revenue: 0 });
  });

  it("returns nothing for an empty period", () => {
    expect(runningMoneyTotals([])).toEqual([]);
  });
});

describe("dayKeyLabel", () => {
  it("reads MM-DD and YYYY-MM-DD keys", () => {
    expect(dayKeyLabel("12-09")).toBe("Dec 9");
    expect(dayKeyLabel("2026-01-02")).toBe("Jan 2");
  });

  it("leaves anything else as it is", () => {
    expect(dayKeyLabel("13-01")).toBe("13-01");
    expect(dayKeyLabel("Week 3")).toBe("Week 3");
  });
});
