import { describe, expect, it } from "vitest";
import {
  buildPeriodBoard,
  localDate,
  periodKey,
  periodLabel,
  rankPeriods,
  type PeriodRows,
} from "./period-leaderboard";

const empty: PeriodRows = { payments: [], leads: [], calls: [], setter: [] };

const call = (created_at: string, extra: Partial<PeriodRows["calls"][number]> = {}) => ({
  created_at,
  showed: false,
  closed: false,
  cash_collected_cents: 0,
  contract_value_cents: 0,
  ...extra,
});

const eod = (activity_date: string, extra: Partial<PeriodRows["setter"][number]> = {}) => ({
  activity_date,
  cash_collected_cents: 0,
  calls_on_calendar: null,
  sets: 0,
  live_calls: 0,
  closes: 0,
  dials: 0,
  ...extra,
});

describe("periodKey", () => {
  it("groups by month, Monday-start week, and day", () => {
    expect(periodKey("2026-12-11", "month")).toBe("2026-12");
    expect(periodKey("2026-12-11", "week")).toBe("2026-12-07"); // Thu → Mon
    expect(periodKey("2026-12-07", "week")).toBe("2026-12-07"); // Mon stays
    expect(periodKey("2026-12-13", "week")).toBe("2026-12-07"); // Sun → previous Mon
    expect(periodKey("2027-01-01", "week")).toBe("2026-12-28"); // across New Year
    expect(periodKey("2026-12-11", "day")).toBe("2026-12-11");
  });
});

describe("localDate", () => {
  it("puts a late-evening payment on the workspace's own day", () => {
    // 03:00 UTC on the 1st is still the 31st in New York.
    expect(localDate("2027-01-01T03:00:00Z", "America/New_York")).toBe("2026-12-31");
    expect(localDate("2027-01-01T03:00:00Z", "UTC")).toBe("2027-01-01");
  });

  it("leaves a bare date alone", () => {
    expect(localDate("2026-12-11", "Pacific/Auckland")).toBe("2026-12-11");
  });
});

describe("periodLabel", () => {
  it("names each kind of period", () => {
    expect(periodLabel("2026-01", "month")).toBe("Jan 2026");
    expect(periodLabel("2026-12-07", "week")).toBe("Week of Dec 7, 2026");
    expect(periodLabel("2026-12-11", "day")).toBe("Fri, Dec 11, 2026");
  });
});

describe("buildPeriodBoard", () => {
  it("takes the larger of payments and team-logged cash, never both", () => {
    const board = buildPeriodBoard(
      {
        ...empty,
        payments: [{ amount_cents: 500_000, collected_at: "2026-01-10T12:00:00Z" }],
        calls: [call("2026-01-10T12:00:00Z", { cash_collected_cents: 300_000 })],
        setter: [eod("2026-01-11", { cash_collected_cents: 100_000 })],
      },
      "UTC",
      {},
    );
    expect(board.grains.month[0]).toMatchObject({ key: "2026-01", cash: 500_000, payments: 1 });

    const teamHigher = buildPeriodBoard(
      {
        ...empty,
        payments: [{ amount_cents: 100_000, collected_at: "2026-02-10T12:00:00Z" }],
        calls: [call("2026-02-10T12:00:00Z", { cash_collected_cents: 300_000 })],
        setter: [eod("2026-02-11", { cash_collected_cents: 100_000 })],
      },
      "UTC",
      {},
    );
    expect(teamHigher.grains.month[0].cash).toBe(400_000);
  });

  it("counts revenue, calls and closes the way the hub does", () => {
    const board = buildPeriodBoard(
      {
        ...empty,
        leads: [{ created_at: "2026-03-02T09:00:00Z" }, { created_at: "2026-03-03T09:00:00Z" }],
        calls: [
          call("2026-03-02T10:00:00Z", {
            showed: true,
            closed: true,
            contract_value_cents: 800_000,
          }),
          call("2026-03-03T10:00:00Z", { showed: true }),
        ],
        setter: [eod("2026-03-02", { sets: 5, calls_on_calendar: 4, closes: 0, dials: 120 })],
      },
      "UTC",
      {},
    );
    expect(board.grains.month[0]).toMatchObject({
      revenue: 800_000,
      leads: 2,
      booked: 4, // EOD 4 beats 2 call rows
      showed: 2,
      closes: 1,
      sets: 5,
      dials: 120,
    });
    expect(board.grains.day.map((d) => d.key)).toEqual(["2026-03-02", "2026-03-03"]);
  });

  it("converts other currencies and flags a missing rate instead of guessing", () => {
    const board = buildPeriodBoard(
      {
        ...empty,
        calls: [
          call("2026-04-01T10:00:00Z", { contract_value_cents: 135_000, original_currency: "CAD" }),
          call("2026-04-02T10:00:00Z", { contract_value_cents: 100_000, original_currency: "EUR" }),
        ],
      },
      "UTC",
      { "CAD|2026-04-01": { rate: 1.35 } },
    );
    expect(board.grains.month[0].revenue).toBe(100_000);
    expect(board.fxIncomplete).toBe(true);
  });
});

describe("rankPeriods", () => {
  const board = buildPeriodBoard(
    {
      ...empty,
      payments: [
        { amount_cents: 10_000_000, collected_at: "2026-01-15T12:00:00Z" },
        { amount_cents: 8_000_000, collected_at: "2026-02-15T12:00:00Z" },
        { amount_cents: 9_000_000, collected_at: "2026-03-15T12:00:00Z" },
        { amount_cents: 2_000_000, collected_at: "2026-04-15T12:00:00Z" },
      ],
      leads: [{ created_at: "2026-05-01T12:00:00Z" }],
    },
    "UTC",
    {},
  );

  it("ranks biggest first and skips periods with none of the metric", () => {
    const r = rankPeriods(board.grains.month, "cash", "month", "2026-03-20", 3);
    expect(r.top.map((p) => [p.rank, p.label, p.value])).toEqual([
      [1, "Jan 2026", 10_000_000],
      [2, "Mar 2026", 9_000_000],
      [3, "Feb 2026", 8_000_000],
    ]);
    expect(r.counted).toBe(4); // May has a lead but no cash
    expect(r.current).toMatchObject({ key: "2026-03", rank: 2, of: 4 });
  });

  it("has no current spot when this period has none of the metric yet", () => {
    expect(rankPeriods(board.grains.month, "cash", "month", "2026-05-02").current).toBeNull();
  });

  it("breaks a tie toward the more recent period", () => {
    const tie = buildPeriodBoard(
      {
        ...empty,
        leads: [{ created_at: "2026-01-05T12:00:00Z" }, { created_at: "2026-02-05T12:00:00Z" }],
      },
      "UTC",
      {},
    );
    expect(rankPeriods(tie.grains.month, "leads", "month", "2026-02-10").top[0].key).toBe(
      "2026-02",
    );
  });
});
