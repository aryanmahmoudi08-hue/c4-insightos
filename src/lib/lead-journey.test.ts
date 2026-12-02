import { describe, expect, it } from "vitest";
import { buildLeadJourney, eventLabel } from "./lead-journey";

const lead = {
  created_at: "2026-11-02T10:00:00Z",
  first_touch_at: "2026-11-01T09:00:00Z",
  source_platform: "instagram",
  application_data: {
    hidden: { utm_source: "instagram", utm_campaign: "free-training-vsl" },
    goal: "x",
  },
};

describe("lead journey", () => {
  it("orders source → application → call → payment, and works out what's left", () => {
    const { steps, summary } = buildLeadJourney({
      lead,
      repName: "Jose",
      calls: [
        {
          id: "c1",
          created_at: "2026-11-02T11:00:00Z",
          scheduled_for: "2026-11-04T17:00:00Z",
          status: "completed",
          showed: true,
          closed: true,
          cancelled: false,
          closer_name: "Sam",
        },
      ],
      client: {
        contract_value_cents: 500000,
        invested_to_date_cents: 999,
        installments_remaining: 2,
        installment_amount_cents: 150000,
        expected_next_payment_date: "2026-12-04",
        payment_plan: "3-pay",
        offer_name: "Mentorship",
        start_date: "2026-11-04",
      },
      payments: [
        {
          collected_at: "2026-11-04T18:00:00Z",
          created_at: "x",
          amount_cents: 200000,
          status: "succeeded",
          processor: "stripe",
          payment_type: "deposit",
        },
        {
          collected_at: "2026-11-20T18:00:00Z",
          created_at: "x",
          amount_cents: 150000,
          status: "failed",
          processor: "stripe",
          payment_type: null,
        },
      ],
      events: [{ event_type: "booked_call", occurred_at: "2026-11-02T11:00:00Z" }],
    });
    expect(steps.map((s) => s.title)).toEqual([
      "Came in through Jose's link",
      "Applied",
      "Booked a call",
      "Closed on the call",
      "Deposit paid",
      "Payment failed",
    ]);
    expect(steps[0].detail).toBe("instagram · free-training-vsl");
    expect(summary).toMatchObject({
      firstTouch: "2026-11-01T09:00:00Z",
      booked: "2026-11-02T11:00:00Z",
      closed: "2026-11-04T17:00:00Z",
      contractCents: 500000,
      paidCents: 200000, // failed payment not counted; payments beat invested_to_date
      leftCents: 300000,
      nextDue: "2026-12-04",
      planLabel: "3-pay · 2 left",
    });
  });

  it("says nothing about money when there's no contract on file", () => {
    const { summary, steps } = buildLeadJourney({ lead: { created_at: "2026-11-02T10:00:00Z" } });
    expect(summary.contractCents).toBeNull();
    expect(summary.leftCents).toBeNull();
    expect(summary.applied).toBeNull();
    expect(steps).toHaveLength(1);
  });

  it("marks a past unshowed call as a no-show and a cancelled one as cancelled", () => {
    const { steps } = buildLeadJourney({
      lead: { created_at: "2026-01-01T00:00:00Z" },
      calls: [
        {
          id: "a",
          created_at: "2026-01-02T00:00:00Z",
          scheduled_for: "2026-01-03T00:00:00Z",
          status: null,
          showed: false,
          closed: false,
          cancelled: false,
        },
        {
          id: "b",
          created_at: "2026-01-04T00:00:00Z",
          scheduled_for: "2026-01-05T00:00:00Z",
          status: null,
          showed: null,
          closed: null,
          cancelled: true,
        },
      ],
    });
    expect(steps.map((s) => s.title)).toContain("No-show");
    expect(steps.map((s) => s.title)).toContain("Call cancelled");
  });

  it("labels unknown event types readably", () => {
    expect(eventLabel("precall_video_watched")).toBe("Watched the pre-call video");
    expect(eventLabel("digest.weekly")).toBe("Digest weekly");
  });
});
