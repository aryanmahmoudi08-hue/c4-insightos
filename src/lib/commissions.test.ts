import { describe, expect, it } from "vitest";
import { payoutFor, repKindOf, repRate, roleRate, teamPayout } from "./commissions";

const rates = {
  closerPct: 10,
  setterPct: 5,
  dialerPct: 5,
  byMember: { "m-star": 12 },
  selfSetEarnsSetterRate: true,
};

describe("rates", () => {
  it("maps roster roles and reads each role's rate", () => {
    expect(repKindOf("closer")).toBe("closer");
    expect(repKindOf("dm_setter")).toBe("setter");
    expect(repKindOf("inbound_dialer")).toBe("dialer");
    expect(repKindOf("owner")).toBeNull();
    expect(roleRate("dialer", rates)).toBe(5);
    expect(roleRate("closer", { closerPct: null, setterPct: 5, dialerPct: null })).toBeNull();
  });

  it("uses a rep's own rate over their role's", () => {
    expect(repRate("closer", rates, "m-star")).toEqual({ pct: 12, own: true });
    expect(repRate("closer", rates, "m-other")).toEqual({ pct: 10, own: false });
    expect(repRate("closer", rates)).toEqual({ pct: 10, own: false });
  });

  it("lets a rep have a rate even when their role has none", () => {
    const r = { closerPct: null, setterPct: null, dialerPct: null, byMember: { m1: 8 } };
    expect(repRate("setter", r, "m1")).toEqual({ pct: 8, own: true });
    expect(repRate("setter", r, "m2").pct).toBeNull();
  });
});

describe("payoutFor", () => {
  it("pays the rate on cash", () => {
    expect(payoutFor({ kind: "setter", rates, cashCents: 200_000 })).toMatchObject({
      pct: 5,
      cents: 10_000,
      selfSet: null,
      totalCents: 10_000,
    });
  });

  it("adds the setter rate on a closer's self-set calls", () => {
    expect(
      payoutFor({ kind: "closer", rates, cashCents: 1_000_000, selfSetCashCents: 400_000 }),
    ).toMatchObject({
      pct: 10,
      cents: 100_000,
      selfSet: { pct: 5, cashCents: 400_000, cents: 20_000 },
      totalCents: 120_000,
    });
  });

  it("skips the setter share when the switch is off or there's no setter rate", () => {
    const off = payoutFor({
      kind: "closer",
      rates: { ...rates, selfSetEarnsSetterRate: false },
      cashCents: 1_000_000,
      selfSetCashCents: 400_000,
    });
    expect(off).toMatchObject({ selfSet: null, totalCents: 100_000 });
    const noSetterRate = payoutFor({
      kind: "closer",
      rates: { ...rates, setterPct: null },
      cashCents: 1_000_000,
      selfSetCashCents: 400_000,
    });
    expect(noSetterRate?.selfSet).toBeNull();
  });

  it("never gives a setter a self-set share", () => {
    expect(
      payoutFor({ kind: "setter", rates, cashCents: 100_000, selfSetCashCents: 100_000 })?.selfSet,
    ).toBeNull();
  });

  it("has no payout when there's no rate", () => {
    expect(
      payoutFor({
        kind: "closer",
        rates: { closerPct: null, setterPct: 5, dialerPct: 5 },
        cashCents: 100_000,
        selfSetCashCents: 100_000,
      }),
    ).toBeNull();
  });

  it("treats the switch as on when it was never saved", () => {
    const r = { closerPct: 10, setterPct: 5, dialerPct: 5 };
    expect(
      payoutFor({ kind: "closer", rates: r, cashCents: 100, selfSetCashCents: 100 })?.selfSet,
    ).not.toBeNull();
  });
});

describe("teamPayout", () => {
  it("adds each closer's payout at their own rate", () => {
    expect(
      teamPayout(
        [
          { memberId: "m-star", cashCents: 1_000_000, selfSetCashCents: 0 }, // 12%
          { memberId: "m-b", cashCents: 500_000, selfSetCashCents: 200_000 }, // 10% + 5% of 200k
          { memberId: null, cashCents: 100_000, selfSetCashCents: 0 }, // role rate 10%
        ],
        "closer",
        rates,
      ),
    ).toEqual({ totalCents: 120_000 + 50_000 + 10_000 + 10_000, selfSetCents: 10_000, people: 3 });
  });

  it("is null when nobody has a rate", () => {
    expect(
      teamPayout([{ memberId: "x", cashCents: 1, selfSetCashCents: 0 }], "closer", {
        closerPct: null,
        setterPct: null,
        dialerPct: null,
      }),
    ).toBeNull();
  });
});
