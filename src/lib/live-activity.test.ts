import { describe, expect, it } from "vitest";
import {
  activityFromEvent,
  buildFeed,
  dayLabel,
  FEED_EVENT_TYPES,
  itemLinks,
  needsAction,
  sinceLabel,
  type FeedEventRow,
} from "./live-activity";

const TZ = "America/New_York";
const ev = (event_type: string, payload: object, at: string, extra: object = {}): FeedEventRow => ({
  id: `${event_type}-${at}`,
  event_type,
  payload,
  occurred_at: at,
  ...extra,
});

describe("activityFromEvent", () => {
  it("shows a payment's USD amount, who paid and what for", () => {
    const item = activityFromEvent(
      ev(
        "payment.collected",
        {
          amount_cents: 200_000,
          currency: "GBP",
          amount_usd_cents: 254_000,
          client_name: "Jordan Ellis",
          product: "Career AI Accelerator",
          processor: "stripe",
        },
        "2026-12-11T15:00:00Z",
      ),
      new Map(),
      TZ,
    );
    expect(item).toMatchObject({
      title: "Payment",
      group: "money",
      tone: "good",
      who: "Jordan Ellis",
      amountCents: 254_000,
      amountKind: "cash",
      detail: "Career AI Accelerator · Stripe",
    });
  });

  it("never treats a foreign amount with no USD figure as dollars", () => {
    const item = activityFromEvent(
      ev(
        "payment.failed",
        { amount_cents: 99_000, currency: "EUR", failure_reason: "card_declined" },
        "2026-12-11T15:00:00Z",
      ),
      new Map(),
      TZ,
    );
    expect(item).toMatchObject({
      title: "Payment failed",
      tone: "bad",
      amountCents: null,
      detail: "card declined",
    });
  });

  it("dates a cancellation by when it happened and says when the call was for", () => {
    const item = activityFromEvent(
      ev(
        "call.cancelled",
        {
          lead: { full_name: "Ana Ruiz" },
          scheduled_for: "2026-12-16T20:00:00Z",
          cancellation_reason: "Found another program",
        },
        "2026-12-11T14:02:00Z",
      ),
      new Map(),
      TZ,
    );
    expect(item).toMatchObject({
      at: "2026-12-11T14:02:00Z",
      title: "Call cancelled",
      who: "Ana Ruiz",
      detail: 'was for Wed, Dec 16, 3:00 PM · "Found another program"',
    });
  });

  it("names a booking's closer and slot", () => {
    const item = activityFromEvent(
      ev(
        "call.booked",
        {
          lead: { full_name: "Ana Ruiz" },
          scheduled_for: "2026-12-16T20:00:00Z",
          closer_name: "Sam",
        },
        "2026-12-11T14:00:00Z",
      ),
      new Map(),
      TZ,
    );
    expect(item?.detail).toBe("for Wed, Dec 16, 3:00 PM · with Sam");
  });

  it("names an applicant from their lead", () => {
    const item = activityFromEvent(
      ev("lead.application_submitted", { application_data: {} }, "2026-12-11T14:00:00Z", {
        subject_id: "lead-1",
      }),
      new Map([["lead-1", "Priya Shah"]]),
      TZ,
    );
    expect(item).toMatchObject({ title: "Application", who: "Priya Shah", group: "leads" });
  });

  it("skips events that aren't business activity", () => {
    expect(
      activityFromEvent(ev("report.daily_sales", {}, "2026-12-11T14:00:00Z"), new Map(), TZ),
    ).toBeNull();
    expect(FEED_EVENT_TYPES).not.toContain("report.daily_sales");
  });
});

describe("buildFeed", () => {
  it("merges events and opt-ins newest first, without listing an applicant twice", () => {
    const feed = buildFeed(
      [
        ev("lead.application_submitted", {}, "2026-12-11T14:00:00Z", { subject_id: "l1" }),
        ev("payment.collected", { amount_usd_cents: 100 }, "2026-12-11T16:00:00Z"),
      ],
      [
        { id: "l1", full_name: "Priya Shah", created_at: "2026-12-11T14:00:00Z" },
        {
          id: "l2",
          full_name: "Leo Park",
          created_at: "2026-12-11T15:00:00Z",
          source_platform: "instagram",
          source_campaign: "Reel 14",
        },
      ],
      TZ,
    );
    expect(feed.map((i) => [i.title, i.who])).toEqual([
      ["Payment", null],
      ["Opt-in", "Leo Park"],
      ["Application", "Priya Shah"],
    ]);
    expect(feed[1].detail).toBe("via Instagram · Reel 14");
  });

  it("keeps the newest items when over the limit", () => {
    const leads = Array.from({ length: 5 }, (_, i) => ({
      id: `l${i}`,
      full_name: null,
      created_at: `2026-12-11T1${i}:00:00Z`,
    }));
    expect(buildFeed([], leads, TZ, 2).map((i) => i.id)).toEqual(["lead-l4", "lead-l3"]);
  });
});

describe("time labels", () => {
  const now = new Date("2026-12-11T18:00:00Z"); // 1 PM in New York
  it("counts recent minutes and hours, then shows the clock", () => {
    expect(sinceLabel("2026-12-11T17:59:40Z", now, TZ)).toBe("just now");
    expect(sinceLabel("2026-12-11T17:48:00Z", now, TZ)).toBe("12m ago");
    expect(sinceLabel("2026-12-11T15:00:00Z", now, TZ)).toBe("3h ago");
    expect(sinceLabel("2026-12-11T06:30:00Z", now, TZ)).toBe("1:30 AM");
  });
  it("groups by the workspace's day, not UTC", () => {
    expect(dayLabel("2026-12-11T14:00:00Z", now, TZ)).toBe("Today");
    // 2 AM UTC on the 11th is still the 10th in New York.
    expect(dayLabel("2026-12-11T02:00:00Z", now, TZ)).toBe("Yesterday");
    expect(dayLabel("2026-12-08T15:00:00Z", now, TZ)).toBe("Tue, Dec 8");
  });
});

describe("acting on items", () => {
  const LEAD = "11111111-1111-4111-8111-111111111111";
  const CLIENT = "22222222-2222-4222-8222-222222222222";
  const item = (event_type: string, payload: object, extra: object = {}) =>
    activityFromEvent(ev(event_type, payload, "2026-12-11T15:00:00Z", extra), new Map(), TZ)!;

  it("knows which lead and client each item is about", () => {
    expect(item("call.cancelled", { lead_id: LEAD }).leadId).toBe(LEAD);
    expect(item("call.booked", { lead: { id: LEAD } }).leadId).toBe(LEAD);
    expect(item("lead.application_submitted", {}, { subject_id: LEAD }).leadId).toBe(LEAD);
    expect(item("payment.failed", { lead_id: LEAD, client_id: CLIENT })).toMatchObject({
      leadId: LEAD,
      clientId: CLIENT,
    });
    // A payment's subject is the payment, not a lead.
    expect(item("payment.collected", {}, { subject_id: LEAD }).leadId).toBeNull();
    expect(item("call.booked", { lead_id: "not-a-uuid" }).leadId).toBeNull();
  });

  it("flags problems and fresh leads as needing someone", () => {
    expect(needsAction(item("payment.failed", {}))).toBe(true);
    expect(needsAction(item("call.cancelled", {}))).toBe(true);
    expect(needsAction(item("lead.application_submitted", {}))).toBe(true);
    expect(needsAction(item("payment.collected", {}))).toBe(false);
    expect(needsAction(item("call.booked", {}))).toBe(false);
  });

  it("links to the conversation, the lead and the payments it's about", () => {
    expect(itemLinks(item("payment.failed", { lead_id: LEAD, client_id: CLIENT }))).toEqual({
      thread: LEAD,
      record: LEAD,
      payments: { client: CLIENT },
    });
    expect(itemLinks(item("payment.collected", { client_name: "Jordan Ellis" })).payments).toEqual({
      q: "Jordan Ellis",
    });
    expect(itemLinks(item("call.booked", {}))).toEqual({
      thread: null,
      record: null,
      payments: null,
    });
  });
});
