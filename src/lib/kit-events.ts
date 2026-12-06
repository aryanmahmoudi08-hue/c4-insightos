/**
 * Kit (formerly ConvertKit) subscriber activity, as it shows in a lead's
 * thread. Marketing email stays in Kit; Ascend OS only listens. Each event
 * Kit sends that's about someone who is already a lead (matched by email)
 * becomes one lead_events row, `kit.<what happened>`, with the form, sequence
 * or tag name Kit sent alongside it.
 *
 * Shapes follow Kit's webhook endpoints (developers.kit.com/webhooks): a
 * delivery is `{ delivery_id, events: [{ id, type, created, data }] }`, and
 * subscriber events carry `data.subscriber` plus the `form`, `sequence` or
 * `tag` that triggered them. Pure and browser-safe: the Lead Journey uses the
 * titles. The signature check is in kit-signature.ts.
 */

/** What Ascend OS subscribes to, and how each reads on a lead's thread. */
export const KIT_EVENTS = {
  "subscriber.subscribed_to_form": { type: "kit.subscribed_to_form", object: "form" },
  "subscriber.added_to_sequence": { type: "kit.added_to_sequence", object: "sequence" },
  "subscriber.sequence_completed": { type: "kit.sequence_completed", object: "sequence" },
  "subscriber.tag_added": { type: "kit.tag_added", object: "tag" },
  "subscriber.tag_removed": { type: "kit.tag_removed", object: "tag" },
  "subscriber.unsubscribed": { type: "kit.unsubscribed", object: null },
  "subscriber.bounced": { type: "kit.bounced", object: null },
  "subscriber.complained": { type: "kit.complained", object: null },
} as const;

export type KitEventName = keyof typeof KIT_EVENTS;
export const KIT_EVENT_NAMES = Object.keys(KIT_EVENTS) as KitEventName[];

/** One event, ready to store against a lead. */
export type KitLeadEvent = {
  /** Kit's event id: the same event delivered twice is stored once. */
  externalId: string;
  email: string;
  eventType: string;
  occurredAt: string;
  payload: { name: string | null; kit_subscriber_id: number | string | null };
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * The events in a delivery Ascend OS can put on a thread. Anything else (an
 * event type we don't subscribe to, one with no email or id) is counted as
 * skipped, never guessed at.
 */
export function parseKitDelivery(body: unknown): { events: KitLeadEvent[]; skipped: number } {
  const list = isObj(body) && Array.isArray(body.events) ? body.events : [];
  const events: KitLeadEvent[] = [];
  let skipped = 0;
  for (const e of list) {
    const known =
      isObj(e) && typeof e.type === "string" ? KIT_EVENTS[e.type as KitEventName] : null;
    const data = isObj(e) && isObj(e.data) ? e.data : null;
    const sub = data && isObj(data.subscriber) ? data.subscriber : null;
    const email = str(sub?.email_address)?.toLowerCase() ?? null;
    const id = isObj(e) ? str(e.id) : null;
    const created = isObj(e) ? str(e.created) : null;
    if (!known || !email || !id || !created || Number.isNaN(Date.parse(created))) {
      skipped++;
      continue;
    }
    const obj = known.object && data && isObj(data[known.object]) ? data[known.object] : null;
    const subId = sub?.id;
    events.push({
      externalId: `kit:${id}`,
      email,
      eventType: known.type,
      occurredAt: new Date(created).toISOString(),
      payload: {
        name: obj ? str((obj as Record<string, unknown>).name) : null,
        kit_subscriber_id: typeof subId === "number" || typeof subId === "string" ? subId : null,
      },
    });
  }
  return { events, skipped };
}

const quoted = (name: unknown, fallback: string) =>
  typeof name === "string" && name ? `“${name}”` : fallback;

/** How a stored Kit event reads on the thread, or null if it isn't one. */
export function kitStep(
  eventType: string,
  payload: unknown,
): { title: string; tone: "bad" | null } | null {
  const name = isObj(payload) ? payload.name : null;
  switch (eventType) {
    case "kit.subscribed_to_form":
      return { title: `Joined the Kit form ${quoted(name, "(unnamed)")}`, tone: null };
    case "kit.added_to_sequence":
      return { title: `Started the Kit sequence ${quoted(name, "(unnamed)")}`, tone: null };
    case "kit.sequence_completed":
      return { title: `Finished the Kit sequence ${quoted(name, "(unnamed)")}`, tone: null };
    case "kit.tag_added":
      return { title: `Tagged ${quoted(name, "(unnamed tag)")} in Kit`, tone: null };
    case "kit.tag_removed":
      return { title: `Tag ${quoted(name, "(unnamed)")} removed in Kit`, tone: null };
    case "kit.unsubscribed":
      return { title: "Unsubscribed from Kit emails", tone: "bad" };
    case "kit.bounced":
      return { title: "A Kit email to them bounced", tone: "bad" };
    case "kit.complained":
      return { title: "Marked a Kit email as spam", tone: "bad" };
    default:
      return null;
  }
}
