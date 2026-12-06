import { describe, expect, it } from "vitest";
import { KIT_EVENT_NAMES, kitStep, parseKitDelivery } from "./kit-events";
import { kitSignature, verifyKitSignature } from "./kit-signature";
import { buildLeadJourney } from "./lead-journey";

const SECRET = "whsec_test_secret";
const NOW = new Date("2026-12-06T12:00:00Z");
const T = String(Math.floor(NOW.getTime() / 1000));

describe("verifyKitSignature", () => {
  const body = '{"delivery_id":1,"events":[]}';
  const good = kitSignature(SECRET, T, body);

  it("accepts Kit's t=,v1= header signed with the whole secret", () => {
    expect(verifyKitSignature(SECRET, `t=${T},v1=${good}`, body, NOW)).toEqual({ ok: true });
  });
  it("accepts any matching v1 while a secret is rotated", () => {
    const other = kitSignature("whsec_old", T, body);
    expect(verifyKitSignature(SECRET, `t=${T},v1=${other},v1=${good}`, body, NOW).ok).toBe(true);
  });
  it("refuses a changed body, a wrong secret, a stale or missing timestamp", () => {
    expect(verifyKitSignature(SECRET, `t=${T},v1=${good}`, body + " ", NOW).ok).toBe(false);
    expect(verifyKitSignature("whsec_other", `t=${T},v1=${good}`, body, NOW).ok).toBe(false);
    const old = String(Number(T) - 301);
    expect(
      verifyKitSignature(SECRET, `t=${old},v1=${kitSignature(SECRET, old, body)}`, body, NOW),
    ).toEqual({
      ok: false,
      reason: "Timestamp too old or in the future",
    });
    expect(verifyKitSignature(SECRET, `v1=${good}`, body, NOW).ok).toBe(false);
    expect(verifyKitSignature(SECRET, null, body, NOW).ok).toBe(false);
    expect(verifyKitSignature(null, `t=${T},v1=${good}`, body, NOW).ok).toBe(false);
  });
  it("signs with HMAC-SHA256 hex over `${t}.${body}`, prefix included in the key", async () => {
    const { createHmac } = await import("node:crypto");
    expect(kitSignature(SECRET, T, body)).toBe(
      createHmac("sha256", "whsec_test_secret").update(`${T}.${body}`).digest("hex"),
    );
  });
});

const sub = (email: string) => ({
  id: 9,
  first_name: "Ana",
  email_address: email,
  state: "active",
  created_at: "2026-11-01T00:00:00Z",
  fields: {},
});

describe("parseKitDelivery", () => {
  it("turns each subscriber event into a lead event with the form, sequence or tag name", () => {
    const { events, skipped } = parseKitDelivery({
      delivery_id: 5,
      events: [
        {
          id: "e1",
          type: "subscriber.subscribed_to_form",
          created: "2026-12-01T10:00:00Z",
          data: { subscriber: sub("Ana@Example.com"), form: { id: 55, name: "Free guide" } },
        },
        {
          id: "e2",
          type: "subscriber.tag_added",
          created: "2026-12-01T10:01:00Z",
          data: { subscriber: sub("ana@example.com"), tag: { id: 42, name: "customer" } },
        },
        {
          id: "e3",
          type: "subscriber.unsubscribed",
          created: "2026-12-01T10:02:00Z",
          data: { subscriber: sub("ana@example.com") },
        },
      ],
    });
    expect(skipped).toBe(0);
    expect(events).toEqual([
      {
        externalId: "kit:e1",
        email: "ana@example.com",
        eventType: "kit.subscribed_to_form",
        occurredAt: "2026-12-01T10:00:00.000Z",
        payload: { name: "Free guide", kit_subscriber_id: 9 },
      },
      expect.objectContaining({
        eventType: "kit.tag_added",
        payload: { name: "customer", kit_subscriber_id: 9 },
      }),
      expect.objectContaining({
        eventType: "kit.unsubscribed",
        payload: { name: null, kit_subscriber_id: 9 },
      }),
    ]);
  });

  it("skips what it can't place rather than guessing", () => {
    const { events, skipped } = parseKitDelivery({
      events: [
        { id: "a", type: "tag.created", created: "2026-12-01T10:00:00Z", data: {} },
        {
          id: "b",
          type: "subscriber.bounced",
          created: "2026-12-01T10:00:00Z",
          data: { subscriber: {} },
        },
        {
          type: "subscriber.bounced",
          created: "2026-12-01T10:00:00Z",
          data: { subscriber: sub("x@y.z") },
        },
        {
          id: "c",
          type: "subscriber.bounced",
          created: "not a date",
          data: { subscriber: sub("x@y.z") },
        },
        "junk",
      ],
    });
    expect(events).toEqual([]);
    expect(skipped).toBe(5);
    expect(parseKitDelivery(null)).toEqual({ events: [], skipped: 0 });
  });

  it("subscribes only to events Kit has live today", () => {
    // Kit rejects "planned" types (link_clicked, email_opened, product_purchased) with a 422.
    expect(KIT_EVENT_NAMES).not.toContain("subscriber.link_clicked");
    expect(KIT_EVENT_NAMES).not.toContain("subscriber.email_opened");
    expect(KIT_EVENT_NAMES).toHaveLength(8);
  });
});

describe("kitStep and the Lead Journey", () => {
  it("names what happened, marking opt-outs and bounces as bad", () => {
    expect(kitStep("kit.added_to_sequence", { name: "Welcome series" })).toEqual({
      title: "Started the Kit sequence “Welcome series”",
      tone: null,
    });
    expect(kitStep("kit.complained", {})).toEqual({
      title: "Marked a Kit email as spam",
      tone: "bad",
    });
    expect(kitStep("kit.tag_added", { name: null })?.title).toBe("Tagged (unnamed tag) in Kit");
    expect(kitStep("booked_call", {})).toBeNull();
  });

  it("puts Kit events on the journey with their names", () => {
    const { steps } = buildLeadJourney({
      lead: { created_at: "2026-12-01T00:00:00Z" },
      events: [
        {
          event_type: "kit.subscribed_to_form",
          occurred_at: "2026-12-02T00:00:00Z",
          payload: { name: "Free guide" },
        },
        { event_type: "kit.unsubscribed", occurred_at: "2026-12-03T00:00:00Z", payload: {} },
      ],
    });
    expect(steps.map((s) => [s.title, s.tone ?? null])).toEqual(
      expect.arrayContaining([
        ["Joined the Kit form “Free guide”", null],
        ["Unsubscribed from Kit emails", "bad"],
      ]),
    );
  });
});
