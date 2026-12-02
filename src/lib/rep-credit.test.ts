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
  { id: "m-dee", name: "Dee", role: "dm_setter", user_id: "u-dee" },
  {
    id: "m-cal",
    name: "Cal Host",
    role: "closer",
    user_id: null,
    calendar_email: "cal@agency.com",
  },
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

describe("automatic credit from the lead's email", () => {
  const clients = [{ id: "k3", lead_id: "L3" }];

  it("credits the setter who owns the lead through their link, ahead of the call's setter", () => {
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k3", closer_member_id: "m-ava" })],
      clients,
      calls: [
        {
          id: "c3",
          lead_id: "L3",
          closed: true,
          scheduled_for: "2026-11-01",
          closer_name: null,
          setter_id: "u-sid",
        },
      ],
      leadOwner: { L3: "m-dee" },
      members,
    });
    expect(r.byMember["m-dee"].setterCents).toBe(1000_00);
    expect(r.byMember["m-sid"]).toBeUndefined();
    expect(r.via.setter.link).toBe(1);
  });

  it("credits the closer whose calendar the call was booked on when no report names one", () => {
    const call = {
      id: "c3",
      lead_id: "L3",
      closed: false,
      scheduled_for: "2026-11-01",
      closer_name: null,
      setter_id: null,
      host_email: "CAL@agency.com",
    };
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k3" })],
      clients,
      calls: [call],
      members,
    });
    expect(r.byMember["m-cal"].closerCents).toBe(1000_00);
    expect(r.via.closer).toMatchObject({ calendar: 1, none: 0 });
    expect(r.via.setter.none).toBe(1);
  });

  it("prefers the closer on the call report over the calendar (a handed-off call)", () => {
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k3" })],
      clients,
      calls: [
        {
          id: "c3",
          lead_id: "L3",
          closed: true,
          scheduled_for: "2026-11-01",
          closer_name: "Ben Ray",
          setter_id: null,
          host_email: "cal@agency.com",
        },
      ],
      members,
    });
    expect(r.byMember["m-ben"].closerCents).toBe(1000_00);
    expect(r.byMember["m-cal"]).toBeUndefined();
    expect(r.via.closer.report).toBe(1);
  });

  it("falls back to the host's name when no calendar email is set", () => {
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k3" })],
      clients,
      calls: [
        {
          id: "c3",
          lead_id: "L3",
          closed: true,
          scheduled_for: "2026-11-01",
          closer_name: null,
          setter_id: null,
          host_email: "ava@elsewhere.com",
          host_name: "Ava Stone",
        },
      ],
      members,
    });
    expect(r.byMember["m-ava"].closerCents).toBe(1000_00);
  });
});

describe('"Who set this call?" on the closer\'s report', () => {
  const report = {
    id: "r1",
    lead_id: null,
    lead_email: "Buyer@Mail.com",
    closed: true,
    scheduled_for: "2026-11-20",
    closer_name: "Ava Stone",
    setter_id: "u-sid",
  };
  const clients = [{ id: "k9", lead_id: "L9", email: "buyer@mail.com" }];

  it("finds a report that only has the lead's email, and credits the setter the closer named", () => {
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k9" })],
      clients,
      calls: [{ ...report, setter_member_id: "m-dee" }],
      leadOwner: { L9: "m-sid" },
      members,
    });
    expect(r.byMember["m-ava"].closerCents).toBe(1000_00);
    expect(r.byMember["m-dee"].setterCents).toBe(1000_00);
    expect(r.byMember["m-sid"]).toBeUndefined();
    expect(r.via.setter.report).toBe(1);
  });

  it("'booked themselves' credits no setter, unless a setter's link brought the lead in", () => {
    const selfBooked = { ...report, self_booked: true };
    const none = creditPayments({
      payments: [pay({ id: "p1", client_id: "k9" })],
      clients,
      calls: [selfBooked],
      members,
    });
    expect(none.byMember["m-sid"]).toBeUndefined();
    expect(none.via.setter.none).toBe(1);

    const viaLink = creditPayments({
      payments: [pay({ id: "p1", client_id: "k9" })],
      clients,
      calls: [selfBooked],
      leadOwner: { L9: "m-dee" },
      members,
    });
    expect(viaLink.byMember["m-dee"].setterCents).toBe(1000_00);
  });

  it("prefers the closed call when the lead and the email point at different calls", () => {
    const r = creditPayments({
      payments: [pay({ id: "p1", client_id: "k9" })],
      clients,
      calls: [
        {
          id: "early",
          lead_id: "L9",
          closed: false,
          scheduled_for: "2026-11-01",
          closer_name: "Ben Ray",
          setter_id: null,
        },
        report,
      ],
      members,
    });
    expect(r.byMember["m-ava"].closerCents).toBe(1000_00);
    expect(r.byMember["m-ben"]).toBeUndefined();
  });
});
