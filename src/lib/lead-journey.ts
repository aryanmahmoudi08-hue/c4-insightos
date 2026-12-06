/**
 * One lead, start to finish: where they came from, when they applied,
 * every call, every stage move, every payment, and what's still owed.
 *
 * Built from what's actually recorded — nothing is inferred. A step with no
 * row behind it isn't shown, and the money summary says "not recorded"
 * rather than showing $0 when there's no contract on file.
 */

import { kitStep } from "./kit-events";

export type JourneyKind = "source" | "touch" | "apply" | "call" | "stage" | "payment" | "event";

export type JourneyStep = {
  at: string;
  kind: JourneyKind;
  title: string;
  detail?: string | null;
  /** USD cents, for payments. */
  amountCents?: number | null;
  tone?: "good" | "bad" | null;
};

export type JourneyInput = {
  lead: {
    created_at: string;
    first_touch_at?: string | null;
    source_platform?: string | null;
    source_campaign?: string | null;
    application_partial?: boolean | null;
    application_data?: Record<string, unknown> | null;
  };
  /** Name of the rep whose link tag the lead arrived with, if any. */
  repName?: string | null;
  events?: { event_type: string; occurred_at: string; payload?: unknown }[];
  touches?: {
    touched_at: string;
    touch_type: string | null;
    title: string | null;
    platform: string | null;
  }[];
  calls?: {
    id: string;
    created_at: string | null;
    scheduled_for: string | null;
    status: string | null;
    showed: boolean | null;
    closed: boolean | null;
    cancelled: boolean | null;
    closer_name?: string | null;
    cash_collected_cents?: number | null;
    contract_value_cents?: number | null;
    original_currency?: string | null;
  }[];
  activities?: { occurred_at: string; title: string | null; activity_type: string }[];
  linkClicks?: { clicked_at: string; label: string | null }[];
  client?: {
    contract_value_cents: number | null;
    invested_to_date_cents: number | null;
    installments_remaining: number | null;
    installment_amount_cents: number | null;
    expected_next_payment_date: string | null;
    payment_plan: string | null;
    offer_name: string | null;
    start_date: string | null;
  } | null;
  payments?: {
    collected_at: string | null;
    created_at: string;
    amount_cents: number;
    status: string | null;
    processor: string | null;
    payment_type: string | null;
  }[];
};

export type JourneySummary = {
  firstTouch: string | null;
  applied: string | null;
  booked: string | null;
  showed: string | null;
  closed: string | null;
  /** USD cents. null = no contract value on file. */
  contractCents: number | null;
  paidCents: number;
  leftCents: number | null;
  nextDue: string | null;
  planLabel: string | null;
};

const PAID = new Set(["succeeded", "paid", "completed", "captured", "settled"]);
const REFUNDED = new Set(["refunded", "partially_refunded"]);

/** Event types the calls and payments tables already show — not repeated. */
const COVERED_BY_CALLS = new Set([
  "booked_call",
  "showed",
  "attended",
  "close",
  "sale",
  "offer",
  "pitch",
]);
const COVERED_BY_PAYMENTS = new Set(["deposit", "refund"]);

const EVENT_LABELS: Record<string, string> = {
  lead_created: "Lead created",
  lead_assigned: "Assigned to a setter",
  first_attempt: "First contact attempt",
  first_connection: "First conversation",
  qualified_conversation: "Qualified in conversation",
  set: "Set for a call",
  booked_call: "Call booked",
  showed: "Showed up to the call",
  attended: "Attended",
  offer: "Offer made",
  pitch: "Pitched",
  close: "Closed",
  sale: "Sale",
  deposit: "Deposit paid",
  refund: "Refunded",
  registered: "Registered for a webinar",
  precall_video_watched: "Watched the pre-call video",
};

export function eventLabel(type: string): string {
  return EVENT_LABELS[type] ?? type.replace(/[._]+/g, " ").replace(/^./, (c) => c.toUpperCase());
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const hidden = (lead: JourneyInput["lead"]) => {
  const h = lead.application_data?.hidden;
  return h && typeof h === "object" ? (h as Record<string, string>) : {};
};

export function buildLeadJourney(input: JourneyInput): {
  steps: JourneyStep[];
  summary: JourneySummary;
} {
  const steps: JourneyStep[] = [];
  const { lead } = input;
  const h = hidden(lead);
  const calls = input.calls ?? [];
  const payments = input.payments ?? [];

  // Where they came from.
  const firstTouch = lead.first_touch_at ?? lead.created_at;
  const via = [h.utm_source ?? lead.source_platform, h.utm_campaign ?? lead.source_campaign]
    .filter(Boolean)
    .join(" · ");
  steps.push({
    at: firstTouch,
    kind: "source",
    title: input.repName ? `Came in through ${input.repName}'s link` : "First seen",
    detail: via || null,
  });

  for (const t of input.touches ?? [])
    steps.push({
      at: t.touched_at,
      kind: "touch",
      title: `${t.touch_type ? cap(t.touch_type.replace(/_/g, " ")) : "Engaged with"}: ${t.title || "untitled content"}`,
      detail: t.platform,
    });

  for (const c of input.linkClicks ?? [])
    steps.push({ at: c.clicked_at, kind: "event", title: `Opened ${c.label || "a link"}` });

  const applied =
    lead.application_data && Object.keys(lead.application_data).length ? lead.created_at : null;
  if (applied)
    steps.push({
      at: applied,
      kind: "apply",
      title: lead.application_partial ? "Started the application" : "Applied",
    });

  const hasPayments = payments.length > 0;
  for (const e of input.events ?? []) {
    if (calls.length && COVERED_BY_CALLS.has(e.event_type)) continue;
    if (hasPayments && COVERED_BY_PAYMENTS.has(e.event_type)) continue;
    if (e.event_type === "lead_created") continue;
    const kit = kitStep(e.event_type, e.payload);
    if (kit) {
      steps.push({ at: e.occurred_at, kind: "event", title: kit.title, tone: kit.tone });
      continue;
    }
    steps.push({ at: e.occurred_at, kind: "event", title: eventLabel(e.event_type) });
  }

  let booked: string | null = null;
  let showed: string | null = null;
  let closed: string | null = null;
  const byTime = [...calls].sort((a, b) =>
    (a.created_at ?? a.scheduled_for ?? "").localeCompare(b.created_at ?? b.scheduled_for ?? ""),
  );
  for (const c of byTime) {
    const bookedAt = c.created_at ?? c.scheduled_for;
    if (bookedAt) {
      booked ??= bookedAt;
      steps.push({
        at: bookedAt,
        kind: "call",
        title: "Booked a call",
        detail: c.scheduled_for
          ? `for ${new Date(c.scheduled_for).toLocaleString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}`
          : null,
      });
    }
    const when = c.scheduled_for ?? bookedAt;
    if (!when) continue;
    if (c.cancelled) {
      steps.push({ at: when, kind: "call", title: "Call cancelled", tone: "bad" });
    } else if (c.closed) {
      closed ??= when;
      showed ??= when;
      steps.push({
        at: when,
        kind: "call",
        title: "Closed on the call",
        detail: c.closer_name ? `with ${c.closer_name}` : null,
        tone: "good",
      });
    } else if (c.showed) {
      showed ??= when;
      steps.push({
        at: when,
        kind: "call",
        title: "Showed, didn't close",
        detail: c.closer_name ? `with ${c.closer_name}` : null,
      });
    } else if (c.showed === false && new Date(when) < new Date()) {
      steps.push({ at: when, kind: "call", title: "No-show", tone: "bad" });
    }
  }

  for (const a of input.activities ?? [])
    steps.push({ at: a.occurred_at, kind: "stage", title: a.title || "Stage changed" });

  let paidCents = 0;
  for (const p of payments) {
    const at = p.collected_at ?? p.created_at;
    const status = (p.status ?? "").toLowerCase();
    const ok = PAID.has(status);
    const refunded = REFUNDED.has(status);
    if (ok) paidCents += p.amount_cents;
    steps.push({
      at,
      kind: "payment",
      title: refunded
        ? "Payment refunded"
        : ok
          ? p.payment_type === "deposit"
            ? "Deposit paid"
            : "Payment received"
          : `Payment ${status || "attempted"}`,
      detail: p.processor,
      amountCents: p.amount_cents,
      tone: ok ? "good" : "bad",
    });
  }

  const client = input.client ?? null;
  // Payments are the record when there are any; otherwise the client's own
  // "invested to date" (which may have been entered by hand).
  if (!hasPayments && client?.invested_to_date_cents) paidCents = client.invested_to_date_cents;
  const contractCents = client?.contract_value_cents ?? null;
  const leftCents = contractCents != null ? Math.max(0, contractCents - paidCents) : null;
  const firstPaid = payments
    .filter((p) => PAID.has((p.status ?? "").toLowerCase()))
    .map((p) => p.collected_at ?? p.created_at)
    .sort()[0];
  closed ??= firstPaid ?? (client?.start_date ? client.start_date : null);

  steps.sort((a, b) => a.at.localeCompare(b.at));
  const earliest = steps[0]?.at ?? firstTouch;

  return {
    steps,
    summary: {
      firstTouch: earliest < firstTouch ? earliest : firstTouch,
      applied,
      booked,
      showed,
      closed,
      contractCents,
      paidCents,
      leftCents,
      nextDue: leftCents ? (client?.expected_next_payment_date ?? null) : null,
      planLabel: client?.payment_plan
        ? client.installments_remaining
          ? `${client.payment_plan} · ${client.installments_remaining} left`
          : client.payment_plan
        : null,
    },
  };
}
