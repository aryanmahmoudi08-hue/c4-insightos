import { describe, expect, it } from "vitest";
import {
  buildMyNumbers,
  datesBetween,
  findMe,
  periodRange,
  repKindOf,
  type MyCallRow,
  type MyEodRow,
} from "./my-numbers";

const rates = { closerPct: 10, setterPct: 5, dialerPct: 5 };
const noRates = { closerPct: null, setterPct: null, dialerPct: null };

const call = (when: string, extra: Partial<MyCallRow> = {}): MyCallRow => ({
  scheduled_for: when,
  created_at: when,
  showed: false,
  closed: false,
  cash_collected_cents: 0,
  contract_value_cents: 0,
  ...extra,
});

const eod = (activity_date: string, extra: Partial<MyEodRow> = {}): MyEodRow => ({
  activity_date,
  cash_collected_cents: 0,
  total_revenue_cents: 0,
  calls_on_calendar: null,
  sets: 0,
  live_calls: 0,
  closes: 0,
  dials: 0,
  ...extra,
});

const base = {
  name: "Sam",
  from: "2026-12-01",
  to: "2026-12-11",
  timeZone: "UTC",
  calls: [] as MyCallRow[],
  eod: [] as MyEodRow[],
  applications: null,
  verified: null,
  rates,
  fxRates: {},
};

describe("findMe", () => {
  const roster = [
    { id: "a", name: "Jordan Blake", role: "closer", user_id: "u1" },
    { id: "b", name: "Sam Rivera", role: "dm_setter", user_id: null },
    { id: "c", name: "Alex Kim", role: "closer", user_id: null },
    { id: "d", name: "Alex Kim", role: "inbound_dialer", user_id: null },
  ];

  it("prefers the linked account", () => {
    expect(findMe(roster, "u1", "Someone Else")).toMatchObject({
      member: { id: "a" },
      matchedBy: "account",
    });
  });

  it("falls back to a single name match, case-insensitive", () => {
    expect(findMe(roster, "u9", " sam rivera ")).toMatchObject({
      member: { id: "b" },
      matchedBy: "name",
    });
  });

  it("refuses to guess between two people with the same name", () => {
    expect(findMe(roster, "u9", "Alex Kim")).toBeNull();
    expect(findMe(roster, "u9", "")).toBeNull();
  });
});

describe("buildMyNumbers", () => {
  it("totals a closer's call reports and pays commission on cash", () => {
    const n = buildMyNumbers({
      ...base,
      kind: "closer",
      calls: [
        call("2026-12-02T15:00:00Z", {
          showed: true,
          closed: true,
          cash_collected_cents: 300_000,
          contract_value_cents: 900_000,
        }),
        call("2026-12-03T15:00:00Z", { showed: true }),
        call("2026-12-04T15:00:00Z", { cancelled: true }),
        call("2026-11-30T15:00:00Z", { cash_collected_cents: 999_999 }), // before the period
      ],
    });
    expect(n.cashCents).toBe(300_000);
    expect(n.revenueCents).toBe(900_000);
    expect(n.commission).toMatchObject({ pct: 10, cents: 30_000, selfSet: null });
    expect(n.counts).toMatchObject({ booked: 2, showed: 2, closes: 1, applications: null });
    expect(n.daily).toHaveLength(11);
    expect(n.daily[1]).toEqual({ d: "2026-12-02", cash: 300_000, revenue: 900_000 });
  });

  it("totals a setter's EOD reports at the setter rate", () => {
    const n = buildMyNumbers({
      ...base,
      kind: "setter",
      applications: 7,
      eod: [
        eod("2026-12-05", {
          cash_collected_cents: 200_000,
          total_revenue_cents: 500_000,
          sets: 4,
          live_calls: 3,
          closes: 1,
        }),
        eod("2026-12-06", { calls_on_calendar: 2, sets: 5 }),
      ],
    });
    expect(n.commission).toMatchObject({ pct: 5, totalCents: 10_000 });
    expect(n.counts).toMatchObject({
      booked: 9, // sets: 4 + 5
      showed: 3,
      closes: 1,
      applications: 7,
      dials: null,
    });
  });

  it("shows no commission when the workspace hasn't set a rate", () => {
    const n = buildMyNumbers({
      ...base,
      kind: "dialer",
      rates: noRates,
      eod: [eod("2026-12-05", { cash_collected_cents: 100_000, dials: 80 })],
    });
    expect(n.commission).toBeNull();
    expect(n.counts.dials).toBe(80);
  });

  it("pays a closer the setter share on calls they set themselves, at their own rate", () => {
    const n = buildMyNumbers({
      ...base,
      kind: "closer",
      memberId: "m1",
      rates: { ...rates, byMember: { m1: 12 } },
      calls: [
        call("2026-12-02T15:00:00Z", { cash_collected_cents: 500_000, self_booked: true }),
        call("2026-12-03T15:00:00Z", { cash_collected_cents: 500_000 }),
      ],
    });
    expect(n.commission).toMatchObject({
      pct: 12,
      ownRate: true,
      cents: 120_000,
      selfSet: { pct: 5, cashCents: 500_000, cents: 25_000 },
      totalCents: 145_000,
    });
  });

  it("carries verified cash and payment count, never adding them in", () => {
    const n = buildMyNumbers({
      ...base,
      kind: "closer",
      verified: { cents: 250_000, payments: 2 },
      calls: [call("2026-12-02T15:00:00Z", { cash_collected_cents: 300_000 })],
    });
    expect(n.cashCents).toBe(300_000);
    expect(n.verified).toEqual({ cents: 250_000, payments: 2 });
    expect(n.counts.payments).toBe(2);
  });

  it("dates a call by the workspace's own day and flags unconverted money", () => {
    const n = buildMyNumbers({
      ...base,
      kind: "closer",
      timeZone: "America/New_York",
      calls: [
        // 02:00 UTC Dec 1 is still Nov 30 in New York: outside the period.
        call("2026-12-01T02:00:00Z", { cash_collected_cents: 100_000 }),
        call("2026-12-05T15:00:00Z", { cash_collected_cents: 100_000, original_currency: "EUR" }),
      ],
    });
    expect(n.cashCents).toBe(0);
    expect(n.fxIncomplete).toBe(true);
  });
});

describe("periodRange / datesBetween", () => {
  it("works out each period from today", () => {
    expect(periodRange("today", "2026-12-11")).toEqual({ from: "2026-12-11", to: "2026-12-11" });
    expect(periodRange("week", "2026-12-11")).toEqual({ from: "2026-12-07", to: "2026-12-11" });
    expect(periodRange("month", "2026-12-11")).toEqual({ from: "2026-12-01", to: "2026-12-11" });
    expect(periodRange("last_month", "2026-12-11")).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
    expect(periodRange("last_month", "2027-01-05")).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  it("lists every day inclusive", () => {
    expect(datesBetween("2026-12-30", "2027-01-02")).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });
});
