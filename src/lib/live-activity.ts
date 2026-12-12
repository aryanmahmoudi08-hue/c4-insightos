/**
 * The Live activity panel: what just happened in the business, newest first.
 *
 * Built only from what is recorded with its real time:
 * - the event bus (`events`): applications, Calendly bookings / reschedules /
 *   cancellations / confirmations, closed deals, payments, failed payments,
 *   refunds, disputes, onboarding forms — each at the moment it fired;
 * - new leads (`leads.created_at`) as opt-ins, since nothing emits
 *   `lead.created`. A lead whose application is already in the feed is not
 *   listed twice.
 *
 * A call's cancellation shows when Calendly told us, not when the call was
 * for. Nothing here is estimated; a field the event didn't carry is left out.
 */

export type ActivityGroup = "money" | "calls" | "leads";
export type ActivityTone = "good" | "bad" | "warn" | null;

export type ActivityItem = {
  id: string;
  at: string;
  kind: string;
  group: ActivityGroup;
  title: string;
  /** The lead or client it's about. */
  who: string | null;
  detail: string | null;
  /** USD cents. */
  amountCents: number | null;
  /** "cash" moved, or a deal's "contract" value. */
  amountKind: "cash" | "contract" | null;
  tone: ActivityTone;
  /** What it's about, for the row's actions. */
  leadId: string | null;
  clientId: string | null;
};

export const FEED_EVENTS: Record<
  string,
  { title: string; group: ActivityGroup; tone: ActivityTone }
> = {
  "lead.application_submitted": { title: "Application", group: "leads", tone: "good" },
  "lead.applied_not_booked": { title: "Applied, hasn't booked", group: "leads", tone: "warn" },
  "lead.unworked": { title: "Lead waiting on a rep", group: "leads", tone: "warn" },
  "onboarding.submitted": { title: "Onboarding form in", group: "leads", tone: "good" },
  "call.booked": { title: "Call booked", group: "calls", tone: "good" },
  "call.confirmed": { title: "Call confirmed", group: "calls", tone: null },
  "call.rescheduled": { title: "Call rescheduled", group: "calls", tone: "warn" },
  "call.cancelled": { title: "Call cancelled", group: "calls", tone: "bad" },
  "call.closed_won": { title: "Deal closed", group: "money", tone: "good" },
  "payment.collected": { title: "Payment", group: "money", tone: "good" },
  "payment.failed": { title: "Payment failed", group: "money", tone: "bad" },
  "payment.refunded": { title: "Refund", group: "money", tone: "bad" },
  "payment.disputed": { title: "Dispute opened", group: "money", tone: "bad" },
};
export const FEED_EVENT_TYPES = Object.keys(FEED_EVENTS);

export type FeedEventRow = {
  id: string;
  event_type: string;
  subject_id?: string | null;
  payload: unknown;
  occurred_at: string;
};

export type FeedLeadRow = {
  id: string;
  full_name: string | null;
  created_at: string;
  source_platform?: string | null;
  source_campaign?: string | null;
};

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  facebook: "Facebook",
  meta_ads: "Meta Ads",
  google: "Google",
  email: "Email",
  referral: "Referral",
  organic: "Organic",
  webinar: "Webinar",
};
export const platformLabel = (p: string | null | undefined) =>
  p ? (PLATFORM_LABEL[p] ?? p.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())) : null;

/** "Tue, Dec 16, 3:00 PM" in the workspace's time zone. */
export function slotLabel(iso: string, timeZone: string): string {
  try {
    return new Date(iso).toLocaleString("en-US", {
      timeZone,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return new Date(iso).toLocaleString("en-US");
  }
}

const joinParts = (parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join(" · ") || null;

export function activityFromEvent(
  row: FeedEventRow,
  leadNames: Map<string, string>,
  timeZone: string,
): ActivityItem | null {
  const def = FEED_EVENTS[row.event_type];
  if (!def) return null;
  const p = obj(row.payload);
  const lead = obj(p.lead);
  const leadName = str(lead.full_name) ?? str(lead.name);
  const uuid = (v: unknown) => (typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
  const base = {
    leadId:
      uuid(p.lead_id) ??
      uuid(lead.id) ??
      (row.event_type.startsWith("lead.") ? uuid(row.subject_id) : null),
    clientId: uuid(p.client_id),
    id: row.id,
    at: row.occurred_at,
    kind: row.event_type,
    group: def.group,
    title: def.title,
    tone: def.tone,
    amountCents: null as number | null,
    amountKind: null as ActivityItem["amountKind"],
  };
  const slot = str(p.scheduled_for);
  const withCloser = str(p.closer_name) ? `with ${str(p.closer_name)}` : null;

  switch (row.event_type) {
    case "lead.application_submitted": {
      const app = obj(p.application_data);
      const who =
        (row.subject_id ? leadNames.get(row.subject_id) : undefined) ??
        str(app.full_name) ??
        str(app.name) ??
        null;
      return { ...base, who, detail: null };
    }
    case "lead.applied_not_booked":
    case "lead.unworked":
      return { ...base, who: leadName, detail: platformLabel(str(lead.source_platform)) };
    case "onboarding.submitted":
      return { ...base, who: str(p.client_name), detail: null };
    case "call.booked":
    case "call.confirmed":
      return {
        ...base,
        who: leadName,
        detail: joinParts([slot ? `for ${slotLabel(slot, timeZone)}` : null, withCloser]),
      };
    case "call.rescheduled":
      return {
        ...base,
        who: leadName,
        detail: joinParts([
          slot ? `now ${slotLabel(slot, timeZone)}` : null,
          str(p.reschedule_reason),
        ]),
      };
    case "call.cancelled":
      return {
        ...base,
        who: leadName,
        detail: joinParts([
          slot ? `was for ${slotLabel(slot, timeZone)}` : null,
          str(p.cancellation_reason) ? `"${str(p.cancellation_reason)}"` : null,
        ]),
      };
    case "call.closed_won": {
      const contract = num(p.contract_value_cents);
      return {
        ...base,
        who: leadName ?? str(p.lead_name),
        detail:
          (str(p.closer_name) ?? str(p.closer))
            ? `by ${str(p.closer_name) ?? str(p.closer)}`
            : null,
        amountCents: contract,
        amountKind: contract != null ? "contract" : null,
      };
    }
    case "payment.collected":
    case "payment.failed":
    case "payment.refunded":
    case "payment.disputed": {
      // amount_usd_cents is the canonical (converted) figure; a payload
      // without one only has a USD amount when its currency is USD.
      const usd =
        num(p.amount_usd_cents) ??
        ((str(p.currency) ?? "USD").toUpperCase() === "USD" ? num(p.amount_cents) : null);
      return {
        ...base,
        who: str(p.client_name) ?? leadName,
        detail: joinParts([
          str(p.product),
          row.event_type === "payment.failed"
            ? (str(p.failure_reason)?.replace(/_/g, " ") ?? null)
            : row.event_type === "payment.collected"
              ? null
              : (str(p.reason)?.replace(/_/g, " ") ?? null),
          platformLabel(str(p.processor)),
        ]),
        amountCents: usd,
        amountKind: usd != null ? "cash" : null,
      };
    }
    default:
      return { ...base, who: leadName, detail: null };
  }
}

export function activityFromLead(lead: FeedLeadRow): ActivityItem {
  return {
    id: `lead-${lead.id}`,
    at: lead.created_at,
    kind: "lead.opt_in",
    group: "leads",
    title: "Opt-in",
    who: str(lead.full_name),
    detail: joinParts([
      platformLabel(lead.source_platform) ? `via ${platformLabel(lead.source_platform)}` : null,
      str(lead.source_campaign),
    ]),
    amountCents: null,
    amountKind: null,
    tone: null,
    leadId: lead.id,
    clientId: null,
  };
}

/** Events and new leads, newest first, one row per moment. */
export function buildFeed(
  events: FeedEventRow[],
  leads: FeedLeadRow[],
  timeZone: string,
  limit = 60,
): ActivityItem[] {
  const leadNames = new Map<string, string>();
  for (const l of leads) {
    const n = str(l.full_name);
    if (n) leadNames.set(l.id, n);
  }
  const applied = new Set(
    events
      .filter((e) => e.event_type === "lead.application_submitted" && e.subject_id)
      .map((e) => e.subject_id as string),
  );
  const items: ActivityItem[] = [];
  for (const e of events) {
    const item = activityFromEvent(e, leadNames, timeZone);
    if (item) items.push(item);
  }
  for (const l of leads) if (!applied.has(l.id)) items.push(activityFromLead(l));
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/** "just now", "4m", "3h", else the clock time; days are grouped separately. */
export function sinceLabel(at: string, now: Date, timeZone: string): string {
  const mins = Math.floor((now.getTime() - new Date(at).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 6 * 60) return `${Math.floor(mins / 60)}h ago`;
  try {
    return new Date(at).toLocaleTimeString("en-US", {
      timeZone,
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return new Date(at).toLocaleTimeString("en-US");
  }
}

const dateKey = (iso: string, timeZone: string) => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
};

/** "Today", "Yesterday", or "Tue, Dec 8", in the workspace's time zone. */
export function dayLabel(at: string, now: Date, timeZone: string): string {
  const key = dateKey(at, timeZone);
  const today = dateKey(now.toISOString(), timeZone);
  const yesterday = dateKey(new Date(now.getTime() - 86_400_000).toISOString(), timeZone);
  if (key === today) return "Today";
  if (key === yesterday) return "Yesterday";
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/* ── Acting on an item ── */

/** Problems someone should pick up: failed / refunded / disputed money,
 *  cancelled or moved calls, and leads waiting on a first touch. */
export function needsAction(item: ActivityItem): boolean {
  if (item.tone === "bad" || item.tone === "warn") return true;
  return item.kind === "lead.opt_in" || item.kind === "lead.application_submitted";
}

/** Where the item's actions go. Only links with something behind them. */
export function itemLinks(item: ActivityItem): {
  thread: string | null;
  record: string | null;
  payments: { client?: string; q?: string } | null;
} {
  const money = item.kind.startsWith("payment.");
  return {
    thread: item.leadId,
    record: item.leadId,
    payments: money
      ? item.clientId
        ? { client: item.clientId }
        : item.who
          ? { q: item.who }
          : {}
      : null,
  };
}

/* ── Shared with the server: who is on what ── */

export type ActivityHandle = { itemKey: string; userId: string; name: string; at: string };
export type LeadHolder = {
  state: "open" | "dm" | "holding" | "expired" | "owned";
  userId: string | null;
  name: string | null;
  expiresAt: string | null;
};
export type ActivityContext = {
  orgId: string;
  me: string;
  canClaim: boolean;
  canAssign: boolean;
  handles: ActivityHandle[];
  leads: Record<string, LeadHolder>;
};
