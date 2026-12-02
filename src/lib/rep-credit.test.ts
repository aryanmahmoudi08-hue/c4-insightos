import { describe, expect, it } from "vitest";
import {
  creditPayments,
  reportedVsVerified,
  verifiedAmount,
  type CreditPayment,
} from "./rep-credit";

const members = [
  { id: "m-ava", name: "Ava Stone", role: "closer", user_id: "u-ava" },
  { id: "m-ben", name: "Ben Ray", role: "closer", user_id: null },
  { id: "m-sid", name: "Sid", role: "dm_setter", user_id: "u-sid" },
];
const pay = (p: Partial<CreditPayment> & { id: string }): CreditPayment => ({
  amount_cents: 1000_00,
  status: "paid",
  client_id: null,
  call_id: null,
  closer_member_id: null,
  setter_member_id: null,
  ...p,
});

describe("what counts as verified cash", () => {
  it("counts paid, nets a partial refund, drops refunded and failed", () => {
    expect(verifiedAmount({ amount_cents: 500, status: "paid" })).toBe(500);
    expect(verifiedAmount({ amount_cents: 500, status: "partial", refunded_cents: 200 })).toBe(300);
    expect(verifiedAmount({ amount_cents: 500, status: "refunded" })).toBe(0);
    expect(verifiedAmount({ amount_cents: 500, status: "failed" })).toBe(0);
  });
});

describe("crediting payments to reps", () => {
  const clients = [
    { id: "k1", lead_id: "L1" },
    { id: "k2", lead_id: "L2" },
  ];
  const calls = [
    {
      id: "c1",
      lead_id: "L1",
      closed: true,
      scheduled_for: "2026-10-01",
      closer_name: "ava stone ",
      setter_id: "u-sid",
    },
    {
      id: "c2",
      lead_id: "L2",
      closed: false,
      scheduled_for: "2026-10-02",
      closer_name: "Nobody Listed",
      setter_id: null,
    },
  ];

  it("names on the payment win over the call", () => {
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k1", closer_member_id: "m-ben" })],
      clients,
      calls,
      members,
    });
    expect(r.byMember["m-ben"].closerCents).toBe(1000_00);
    expect(r.byMember["m-ava"]).toBeUndefined();
    // The setter still comes from the call when the payment names none.
    expect(r.byMember["m-sid"].setterCents).toBe(1000_00);
  });

  it("follows client → lead → closed call, and credits every installment", () => {
    const r = creditPayments({
      payments: [
        pay({ id: "p1", client_id: "k1", amount_cents: 500_00 }),
        pay({ id: "p2", client_id: "k1", amount_cents: 500_00 }),
      ],
      clients,
      calls,
      members,
    });
    expect(r.byMember["m-ava"]).toMatchObject({ closerCents: 1000_00, payments: 2 });
  });

  it("uses the lead's assigned setter when the call has none", () => {
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k2", closer_member_id: "m-ben" })],
      clients,
      calls,
      leadSetter: { L2: "u-sid" },
      members,
    });
    expect(r.byMember["m-sid"].setterCents).toBe(1000_00);
  });

  it("puts payments with no findable closer on the Who sold this? list", () => {
    const r = creditPayments({
      payments: [
        pay({ id: "p-unknown-closer", client_id: "k2" }),
        pay({ id: "p-no-client" }),
        pay({ id: "p-refunded", status: "refunded" }),
      ],
      clients,
      calls,
      members,
    });
    expect(r.unassigned).toEqual(["p-unknown-closer", "p-no-client"]);
    expect(r.verifiedCents).toBe(2000_00);
  });
});

describe("reported vs verified", () => {
  it("lines up each closer's report against the ledger, biggest gap first", () => {
    const credit = creditPayments({
      payments: [pay({ id: "p1", closer_member_id: "m-ava", amount_cents: 2000_00 })],
      clients: [],
      calls: [],
      members,
    });
    const rows = reportedVsVerified(
      { "Ava Stone": 5000_00, "Ben Ray": 0, "Typo Name": 300_00 },
      credit,
      members,
    );
    expect(rows).toEqual([
      {
        memberId: "m-ava",
        name: "Ava Stone",
        reportedCents: 5000_00,
        verifiedCents: 2000_00,
        gapCents: 3000_00,
      },
      {
        memberId: null,
        name: "Typo Name",
        reportedCents: 300_00,
        verifiedCents: 0,
        gapCents: 300_00,
      },
    ]);
  });
});
