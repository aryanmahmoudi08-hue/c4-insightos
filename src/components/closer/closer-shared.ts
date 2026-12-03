import { buildDemoCoreDataset } from "@/lib/demo-fixtures";
import { OBJECTION_CATEGORIES } from "@/lib/objection-taxonomy";
import { type RepMetricOption } from "@/components/rep-leaderboard";
import { type ChipTone } from "@/components/ui/badge";

// Em-dash, not "0.0%", with no denominator — the same convention dev-mock-data's
// own `pct` already uses. All three call sites render this string directly.
export const pct = (n: number, d: number) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : "—");

export const fmtN0 = (n: number) => Math.round(n).toLocaleString();

// Same 5-color palette as the Setter Scorecard's radar
// (src/components/activity-module.tsx) — kept as its own local copy here
// rather than a shared export since that file doesn't currently export it;
// duplicating 5 color values is simpler than introducing a new shared
// module for it, and keeps the two scorecards visually identical.
export const CLOSER_RADAR_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-5)",
  "var(--chart-4)",
];

export const CLOSER_SOURCES = [
  "Instagram Spiderweb",
  "Keyword",
  "Inbound",
  "Referral",
  "Ads",
  "Other",
];

export interface CloserLbPerson {
  name: string;
  cash: number;
  closes: number;
  /** Null when the rate has no denominator — a closer with no shows has no close rate. */
  closeRate: number | null;
  showRate: number | null;
  offers: number;
  avgCashCall: number;
  deposits: number;
}

// Part C3 — exact per-role metric option list for Closer's leaderboard selector.
// Factory (not a static array) so the dollar-formatted entries can be built
// with the live display-currency formatter rather than a fixed USD helper.
export function buildCloserMetrics(
  fmtMoney: (cents: number) => string,
): RepMetricOption<CloserLbPerson>[] {
  return [
    {
      key: "cash",
      label: "Cash Collected",
      spectrum: "hot",
      primary: (p) => fmtMoney(p.cash),
      secondary: (p) => (p.closeRate === null ? "— close" : `${p.closeRate.toFixed(0)}% close`),
      rankBy: (p) => p.cash,
    },
    {
      key: "closes",
      label: "Closes",
      spectrum: "hot",
      primary: (p) => `${p.closes} closes`,
      secondary: (p) => fmtMoney(p.cash),
      rankBy: (p) => p.closes,
    },
    {
      key: "closeRate",
      label: "Close Rate",
      spectrum: "hot",
      primary: (p) => (p.closeRate === null ? "—" : `${p.closeRate.toFixed(0)}%`),
      secondary: (p) => `${p.closes} closes`,
      rankBy: (p) => p.closeRate ?? 0,
    },
    {
      key: "showRate",
      label: "Show Rate",
      spectrum: "mid",
      primary: (p) => (p.showRate === null ? "—" : `${p.showRate.toFixed(0)}%`),
      secondary: (p) => `${p.offers} offers`,
      rankBy: (p) => p.showRate ?? 0,
    },
    {
      key: "offers",
      label: "Offers Made",
      spectrum: "mid",
      primary: (p) => `${p.offers} offers`,
      secondary: (p) => (p.closeRate === null ? "— close" : `${p.closeRate.toFixed(0)}% close`),
      rankBy: (p) => p.offers,
    },
    {
      key: "avgCashCall",
      label: "Avg Cash-Call",
      spectrum: "hot",
      primary: (p) => fmtMoney(p.avgCashCall),
      secondary: (p) => `${p.closes} closes`,
      rankBy: (p) => p.avgCashCall,
    },
    {
      key: "deposits",
      label: "Deposits",
      spectrum: "mid",
      primary: (p) => `${p.deposits} deposits`,
      secondary: (p) => (p.closeRate === null ? "— close" : `${p.closeRate.toFixed(0)}% close`),
      rankBy: (p) => p.deposits,
    },
  ];
}

// All 8 real values of the `call_status` DB enum — the dropdown previously
// exposed only 4, which meant "Showed"/"No Show"/"Offer Made"/"Rescheduled"
// were only ever reachable by editing a row some other way, never from this
// form. Values/order match the actual enum, not a second invented list.
export const STATUS_OPTIONS = [
  { value: "booked", label: "Booked" },
  { value: "showed", label: "Showed" },
  { value: "no_show", label: "No Show" },
  { value: "offer_made", label: "Offer Made" },
  { value: "closed", label: "Closed Won" },
  { value: "disqualified", label: "DQ" },
  { value: "follow_up", label: "Follow Up" },
  { value: "rescheduled", label: "Rescheduled" },
] as const;

// Spec section 5's exact multiple-choice disposition list — the closer's own
// reason for the outcome, distinct from `status` (call lifecycle state).
export const DISPOSITION_OPTIONS = [
  { value: "closed", label: "Closed" },
  { value: "follow_up", label: "Follow-up" },
  { value: "nurture", label: "Nurture" },
  { value: "no_decision", label: "No Decision" },
  { value: "price", label: "Price" },
  { value: "timing", label: "Timing" },
  { value: "partner_spouse", label: "Partner/Spouse" },
  { value: "upsell", label: "Upsell" },
  { value: "unqualified", label: "Unqualified" },
  { value: "competitor", label: "Competitor" },
  { value: "other", label: "Other" },
] as const;

export const OBJECTION_STAGE_OPTIONS = [
  { value: "rapport", label: "Rapport" },
  { value: "discovery", label: "Discovery" },
  { value: "presentation", label: "Presentation" },
  { value: "offer", label: "Offer" },
  { value: "close", label: "Close" },
  { value: "follow_up", label: "Follow-up" },
  { value: "unspecified", label: "Unspecified" },
] as const;

// Canonical objection taxonomy (src/lib/objection-taxonomy.ts) — the same
// list the Closer EOD's structured Objections? field uses, so this
// dialog's "Objection category" picker and the "By category" breakdown
// below never drift from the EOD form's own list.
export const OBJECTION_CATEGORY_OPTIONS = OBJECTION_CATEGORIES;

export const GAP_CATEGORY_OPTIONS = [
  { value: "discovery", label: "Discovery" },
  { value: "objection_handling", label: "Objection Handling" },
  { value: "closing", label: "Closing" },
  { value: "follow_up", label: "Follow-up" },
  { value: "rapport", label: "Rapport" },
  { value: "offer_framing", label: "Offer Framing" },
  { value: "other", label: "Other" },
] as const;

export const STATUS_LABEL: Record<string, string> = {
  booked: "Booked",
  showed: "Showed",
  no_show: "No Show",
  offer_made: "Offer Made",
  closed: "Closed Won",
  disqualified: "DQ",
  follow_up: "Follow Up",
  rescheduled: "Rescheduled",
};

export const STATUS_TONE_KEY: Record<string, ChipTone> = {
  booked: "info",
  showed: "info",
  no_show: "warning",
  offer_made: "info",
  closed: "success",
  disqualified: "destructive",
  follow_up: "warning",
  rescheduled: "warning",
};

/**
 * Demo / Preview Data mode (Priority 5) — this page's own real `calls`
 * query shape, sliced from the shared `buildDemoCoreDataset()` fixture.
 * Fields the fixture doesn't model (time_to_close_seconds, key_moment,
 * source_format/content_id, recovered_from_call_id) stay `null`, same
 * honest state a real call without that data already shows — never
 * invented to look more complete than the fixture actually is.
 */
/** "Who set this call?" — the lead booked themselves. */
export const SELF_BOOKED = "self_booked";

export function demoCloserCalls(from: string, to: string) {
  const demo = buildDemoCoreDataset();
  const leadById = new Map(demo.leads.map((l) => [l.id, l]));
  return demo.calls
    .filter((c) => c.scheduled_for >= `${from}T00:00:00` && c.scheduled_for <= `${to}T23:59:59`)
    .map((c) => {
      const lead = leadById.get(c.lead_id);
      return {
        id: c.id,
        scheduled_for: c.scheduled_for,
        status: c.status,
        showed: c.showed,
        offer_made: c.offer_made,
        closed: c.closed,
        contract_value_cents: c.contract_value_cents,
        cash_collected_cents: c.cash_collected_cents,
        deposit_cents: c.deposit_cents,
        original_currency: "USD",
        payment_plan: c.payment_plan,
        call_summary: null as string | null,
        recording_url: null as string | null,
        closer_name: c.closer_name,
        lead_email: c.lead_email,
        time_to_close_seconds: null as number | null,
        key_moment: null as string | null,
        disposition: c.disposition,
        duration_seconds: c.duration_seconds,
        talk_seconds: c.talk_seconds,
        recovered_from_call_id: null as string | null,
        setter_id: c.setter_id,
        source_platform: c.source_platform,
        source_format: null as string | null,
        source_content_id: null as string | null,
        source_campaign: c.source_campaign,
        // Demo Mode never fabricates follow-up detail data (spec: "Do not
        // use mock data") — these render the honest "—" empty state.
        eod_lead_status: null as string | null,
        requested_followup_at: null as string | null,
        followup_amount_pitched_cents: null as number | null,
        followup_reason: null as string | null,
        followup_reason_other: null as string | null,
        followup_notes: null as string | null,
        leads: lead
          ? { id: lead.id, full_name: lead.full_name, handle: lead.handle, email: lead.email }
          : null,
      };
    });
}
