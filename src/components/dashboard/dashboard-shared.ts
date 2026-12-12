import { supabase } from "@/integrations/supabase/client";
import { buildDemoCoreDataset } from "@/lib/demo-fixtures";
import {
  matchesWebinarFilter,
  type WebinarFilterValue,
  type WebinarRecord,
} from "@/lib/webinar-filter";
import { type RepMetricOption } from "@/components/rep-leaderboard";
import { type DetailColumn } from "@/components/metric-detail-panel";
import { type Derivation } from "@/lib/funnel-derivation";
import { disqualifiedLeadCount, computeDisqualified } from "@/lib/disqualification";
import { sumNormalizedCents, type HistoricalFxRateMap } from "@/lib/currency";
import { fetchFxRates } from "@/hooks/use-fx-rates";
import { type SpectrumPosition } from "@/lib/spectrum";
import { type SocialPlatform, normalizeSocialPlatform } from "@/lib/social-platform";
import { type AcquisitionSource, acquisitionSourceMatches } from "@/lib/acquisition-source";

export const fmt = (n: number) => new Intl.NumberFormat("en-US").format(Math.round(n));

// Em-dash, not "0.0%", with no denominator. Every current call site already
// guards the denominator itself, so this is defensive — but a fallback that
// silently invents a measurement is the wrong thing to leave lying around.
export const pct = (n: number, d: number) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : "—");

export interface HubCloserPerson {
  name: string;
  calls: number;
  closes: number;
  cash: number;
  revenue: number;
}

export interface HubSetterPerson {
  name: string;
  sets: number;
  closes: number;
  cash: number;
  revenue: number;
}

// Part 7 — Top Closers ranks by Closes / Cash Collected / Revenue Generated;
// Top Setters ranks by Sets / Cash Collected / Revenue Generated. Same
// RepMetricOption/RepLeaderboard pattern the rep dashboards already use, not
// a new leaderboard, scoped to just these 3 metrics per role per the brief.
// Factories (not module-scope constants) because their dollar formatting now
// comes from the display-currency-aware `money` returned by useMoney(),
// which only exists inside a component.
export const buildHubCloserMetrics = (
  money: (c: number) => string,
): RepMetricOption<HubCloserPerson>[] => [
  {
    key: "closes",
    label: "Closes",
    spectrum: "hot",
    primary: (p) => `${p.closes}`,
    secondary: (p) => money(p.cash),
    rankBy: (p) => p.closes,
  },
  {
    key: "cash",
    label: "Cash Collected",
    spectrum: "hot",
    primary: (p) => money(p.cash),
    secondary: (p) => `${p.closes} closed`,
    rankBy: (p) => p.cash,
  },
  {
    key: "revenue",
    label: "Revenue Generated",
    spectrum: "hot",
    primary: (p) => money(p.revenue),
    secondary: (p) => `${p.closes} closed`,
    rankBy: (p) => p.revenue,
  },
];

export const buildHubSetterMetrics = (
  money: (c: number) => string,
): RepMetricOption<HubSetterPerson>[] => [
  {
    key: "sets",
    label: "Sets",
    spectrum: "mid",
    primary: (p) => `${p.sets} sets`,
    secondary: (p) => `${p.closes} closes`,
    rankBy: (p) => p.sets,
  },
  {
    key: "cash",
    label: "Cash Collected",
    spectrum: "hot",
    primary: (p) => money(p.cash),
    secondary: (p) => `${p.sets} sets`,
    rankBy: (p) => p.cash,
  },
  {
    key: "revenue",
    label: "Revenue Generated",
    spectrum: "hot",
    primary: (p) => money(p.revenue),
    secondary: (p) => `${p.sets} sets`,
    rankBy: (p) => p.revenue,
  },
];

export async function fetchPeriod(
  orgId: string,
  from: string,
  to: string,
  filters: {
    socialPlatform: SocialPlatform | "all";
    acquisitionSource: AcquisitionSource | "all" | "__webinar__";
    webinarFilter: WebinarFilterValue;
    webinarsById: Map<string, WebinarRecord>;
  },
  demoMode = false,
  fxFn?: (opts: {
    data: { pairs: { currency: string; date: string }[] };
  }) => Promise<{ rates: HistoricalFxRateMap }>,
) {
  const fromISO = `${from}T00:00:00`;
  const toISO = `${to}T23:59:59`;

  let payList: { amount_cents: number | null; collected_at: string | null }[];
  let leadsRaw: {
    id: string;
    created_at: string | null;
    source_platform: string | null;
    source_campaign: string | null;
    full_name: string | null;
    email: string | null;
    status: string | null;
    source_webinar_id?: string | null;
  }[];
  let callsRaw: {
    id: string;
    lead_id: string | null;
    status: string | null;
    showed: boolean | null;
    closed: boolean | null;
    offer_made: boolean | null;
    contract_value_cents: number | null;
    cash_collected_cents: number | null;
    created_at: string | null;
    source_platform: string | null;
    source_campaign: string | null;
    lead_email: string | null;
    closer_name: string | null;
    scheduled_for: string | null;
    // Optional: demo-mode fixture rows don't carry this (sumNormalizedCents
    // defaults a missing currency to USD, same as this app's implicit
    // behavior everywhere before original_currency existed — demo mode's
    // numbers are unaffected by this fix either way).
    original_currency?: string | null;
  }[];
  let contentRaw: { views: number | null; leads_generated: number | null; captured_at: string }[];
  // Real per-call webinar attribution, only ever fetched when the Webinar
  // filter branch is selected (see below) — never fabricated for demo mode,
  // which has no webinar fixture of its own.
  let callWebinarLinks: Array<{ id: string; source_webinar_id: string | null }>;
  let settersRaw: {
    cash_collected_cents: number | null;
    total_revenue_cents: number | null;
    calls_on_calendar: number | null;
    live_calls: number | null;
    sets: number | null;
    closes: number | null;
    activity_date: string;
    original_currency?: string | null;
  }[];

  if (demoMode) {
    // Demo / Preview Data mode (Priority 5) — Main Hub joins the isolated
    // demo system already used by Attribution/Calls on Calendar. Same
    // in-memory fixture (buildDemoCoreDataset), filtered to this period the
    // same way the real branch below filters with `.gte()/.lte()` — nothing
    // downstream of this branch needs to know the difference.
    const demo = buildDemoCoreDataset();
    payList = demo.payments
      .filter((p) => p.collected_at >= fromISO && p.collected_at <= toISO)
      .map((p) => ({ amount_cents: p.amount_cents, collected_at: p.collected_at }));
    leadsRaw = demo.leads.filter((l) => l.created_at >= fromISO && l.created_at <= toISO);
    callsRaw = demo.calls.filter((c) => c.created_at >= fromISO && c.created_at <= toISO);
    contentRaw = demo.contentMetrics.filter(
      (m) => m.captured_at >= fromISO && m.captured_at <= toISO,
    );
    settersRaw = demo.setterActivity.filter(
      (a) => a.activity_date >= from && a.activity_date <= to,
    );
    callWebinarLinks = [];
  } else {
    // calls.source_webinar_id is real (the additive analytics migration)
    // but not yet in the generated client type snapshot, and isn't worth
    // losing the main `calls` query's strict typing over — fetched as its
    // own small, narrowly-typed lookup, only when the Webinar filter branch
    // is actually selected (same documented gap webinar-analytics.tsx and
    // closer.tsx already work around).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const webinarLinkDb = supabase as any;
    const [pays, leads, calls, content, setters, callWebinarLinksRes] = await Promise.all([
      supabase
        .from("payments")
        .select("amount_cents, collected_at")
        .eq("org_id", orgId)
        // Money actually received: failed and refunded payments are not cash.
        .in("status", ["paid", "partial"])
        .gte("collected_at", fromISO)
        .lte("collected_at", toISO),
      // full_name/email/lead_email/closer_name/scheduled_for are only read by
      // the Level 4 funnel drilldown panel (which only ever looks at the
      // current-period call's leadRows/callRows), but Supabase's typed
      // `.select()` needs a literal string — not a conditional — to infer row
      // types, so both periods fetch the same superset of columns.
      supabase
        .from("leads")
        .select(
          "id, created_at, source_platform, source_campaign, full_name, email, status, source_webinar_id",
        )
        .eq("org_id", orgId)
        .gte("created_at", fromISO)
        .lte("created_at", toISO),
      supabase
        .from("calls")
        .select(
          "id, lead_id, status, showed, closed, offer_made, contract_value_cents, cash_collected_cents, created_at, source_platform, source_campaign, lead_email, closer_name, scheduled_for, original_currency",
        )
        .eq("org_id", orgId)
        .gte("created_at", fromISO)
        .lte("created_at", toISO),
      supabase
        .from("content_metrics")
        .select("views, leads_generated, captured_at")
        .eq("org_id", orgId)
        .gte("captured_at", fromISO)
        .lte("captured_at", toISO),
      supabase
        .from("setter_activity")
        .select(
          "cash_collected_cents, total_revenue_cents, calls_on_calendar, live_calls, sets, closes, activity_date, original_currency",
        )
        .eq("org_id", orgId)
        .gte("activity_date", from)
        .lte("activity_date", to),
      filters.acquisitionSource === "__webinar__"
        ? webinarLinkDb
            .from("calls")
            .select("id, source_webinar_id")
            .eq("org_id", orgId)
            .gte("created_at", fromISO)
            .lte("created_at", toISO)
        : Promise.resolve({ data: [] as Array<{ id: string; source_webinar_id: string | null }> }),
    ]);
    payList = pays.data ?? [];
    leadsRaw = leads.data ?? [];
    callsRaw = calls.data ?? [];
    contentRaw = content.data ?? [];
    settersRaw = setters.data ?? [];
    callWebinarLinks = (callWebinarLinksRes.data ?? []) as Array<{
      id: string;
      source_webinar_id: string | null;
    }>;
  }
  const callWebinarById = new Map(callWebinarLinks.map((c) => [c.id, c.source_webinar_id]));

  const matchesSocialPlatform = (row: {
    source_platform?: string | null;
    source_campaign?: string | null;
  }) =>
    filters.socialPlatform === "all" ||
    normalizeSocialPlatform(row.source_campaign, row.source_platform) === filters.socialPlatform;
  // Webinar is a nested branch of Acquisition Source, not a separate
  // filter — only one of the two facets is active at a time, matching the
  // merged control.
  const matchesAcquisitionOrWebinar = (
    row: { source_platform?: string | null },
    webinarId: string | null,
  ) =>
    filters.acquisitionSource === "__webinar__"
      ? matchesWebinarFilter(filters.webinarFilter, webinarId, filters.webinarsById)
      : // Priority 7 fix — this previously passed `row.source_campaign` (a
        // campaign NAME, e.g. "Q4 Instagram Push") as the acquisition-source
        // evidence, which only ever matched by accidental substring overlap.
        // `row.source_platform` is the real, same evidence the Platform
        // filter above already uses — no `traffic_sources.category` join
        // exists at this query level (unlike Attribution Command Center's
        // dedicated query), so Acquisition Source and Platform will often
        // agree here; that's honest given what's actually available, not a
        // fabricated distinction.
        acquisitionSourceMatches(
          null,
          filters.acquisitionSource as AcquisitionSource | "all",
          row.source_platform,
        );
  const leadList = leadsRaw.filter(
    (l) => matchesSocialPlatform(l) && matchesAcquisitionOrWebinar(l, l.source_webinar_id ?? null),
  );
  const callList = callsRaw.filter(
    (c) =>
      matchesSocialPlatform(c) && matchesAcquisitionOrWebinar(c, callWebinarById.get(c.id) ?? null),
  );
  const contentList =
    filters.socialPlatform === "all" && filters.acquisitionSource === "all" ? contentRaw : [];
  const setterList =
    filters.socialPlatform === "all" && filters.acquisitionSource === "all" ? settersRaw : [];
  const paymentsCash =
    filters.socialPlatform === "all" && filters.acquisitionSource === "all"
      ? payList.reduce((s, p) => s + (p.amount_cents ?? 0), 0)
      : 0;
  // Remediation (currency-mixing audit, docs/ascendos-currency-mixing-audit.md
  // §dashboard.tsx): calls/setter_activity cash/contract fields carry a real
  // original_currency never converted — normalize to USD before summing,
  // same proven sumNormalizedCents() infrastructure as closer.tsx/
  // weekly-report.server.ts, not a second system. fxFn is undefined in tests
  // that call fetchPeriod directly without a bound server fn — treat as "no
  // rates available" (every non-USD row excluded, never guessed as USD).
  const fxRates = fxFn
    ? await fetchFxRates(
        fxFn,
        {
          rows: callList,
          getCurrency: (c: (typeof callList)[number]) => c.original_currency,
          getDate: (c: (typeof callList)[number]) =>
            c.scheduled_for?.slice(0, 10) ?? c.created_at?.slice(0, 10),
        },
        {
          rows: setterList,
          getCurrency: (a: (typeof setterList)[number]) => a.original_currency,
          getDate: (a: (typeof setterList)[number]) => a.activity_date,
        },
      )
    : {};
  const callsCashSum = sumNormalizedCents(
    callList,
    (c) => c.cash_collected_cents,
    (c) => c.original_currency,
    (c) => c.scheduled_for?.slice(0, 10) ?? c.created_at?.slice(0, 10),
    fxRates,
  );
  const contractValueSum = sumNormalizedCents(
    callList,
    (c) => c.contract_value_cents,
    (c) => c.original_currency,
    (c) => c.scheduled_for?.slice(0, 10) ?? c.created_at?.slice(0, 10),
    fxRates,
  );
  const setterCashSum = sumNormalizedCents(
    setterList,
    (a) => a.cash_collected_cents,
    (a) => a.original_currency,
    (a) => a.activity_date,
    fxRates,
  );
  const callsCash = callsCashSum.usdCents;
  const setterCash = setterCashSum.usdCents;
  const fxIncomplete =
    !callsCashSum.isComplete || !contractValueSum.isComplete || !setterCashSum.isComplete;
  // Unified cash = max of (payments) vs (sales-team self-reported). Avoids double counting
  // when both sources record the same dollars; surfaces sales data when payments aren't wired.
  const reportedCash = callsCash + setterCash;
  // Funnel: take max of (per-call rows) vs (sales-team day logs) so the tiles populate
  // regardless of whether the data lands in calls/* or setter_activity/*.
  const callsBooked = callList.length;
  const callsShowed = callList.filter((c) => c.showed).length;
  const callsOffers = callList.filter((c) => c.offer_made).length;
  const callsClosed = callList.filter((c) => c.closed).length;
  const setterBooked = setterList.reduce((s, a) => s + (a.calls_on_calendar ?? a.sets ?? 0), 0);
  const setterShowed = setterList.reduce((s, a) => s + (a.live_calls ?? 0), 0);
  const setterClosed = setterList.reduce((s, a) => s + (a.closes ?? 0), 0);
  return {
    cash: Math.max(paymentsCash, reportedCash),
    paymentsCash,
    callsCash,
    setterCash,
    fxIncomplete,
    newLeads: leadList.length,
    totalCalls: Math.max(callsBooked, setterBooked),
    showed: Math.max(callsShowed, setterShowed),
    offers: callsOffers,
    closed: Math.max(callsClosed, setterClosed),
    contractValue: contractValueSum.usdCents,
    views: contentList.reduce((s, m) => s + (m.views ?? 0), 0),
    contentLeads: contentList.reduce((s, m) => s + (m.leads_generated ?? 0), 0),
    // Priority 2/3 — canonical disqualification count (leads.status /
    // calls.status === "disqualified", deduped by lead — see
    // src/lib/disqualification.ts). unattributed = real disqualification
    // events with no linked lead record (the free-text EOD flow), surfaced
    // honestly rather than folded into a "leads" count they don't belong to.
    disqualified: disqualifiedLeadCount(leadList, callList),
    disqualifiedUnattributed: computeDisqualified(leadList, callList).unattributed,
    // Row-level data for the Level 4 funnel diagnostic's record drilldowns —
    // only the current-period call renders these, but returning them from
    // both is cheap and keeps fetchPeriod's shape uniform.
    leadRows: leadList,
    callRows: callList,
  };
}

export const FUNNEL_LABELS = [
  "Views",
  "Leads",
  "Booked",
  "Showed",
  "Offers",
  "Disqualified",
  "Closed",
] as const;

export const FUNNEL_SPECTRUM: SpectrumPosition[] = [
  "cold",
  "cold",
  "mid",
  "mid",
  "mid",
  "mid",
  "hot",
];

export const NO_UPSTREAM: Derivation = {
  status: "insufficient_data",
  sentence: "No row-level records or upstream constraint to derive for this stage.",
};

export const NOT_A_FUNNEL_STAGE_CAP: Derivation = {
  status: "insufficient_data",
  sentence:
    "A content attribution breakdown, not a funnel stage — no upstream constraint to derive.",
};

export const NOT_A_FUNNEL_STAGE_WORKING: Derivation = {
  status: "insufficient_data",
  sentence:
    "A content attribution breakdown, not a funnel stage — no prior-period comparison to derive.",
};

// Leads and calls are different real shapes, so both funnel-drilldown
// branches map into one shared display record — keeps a single concrete T
// for MetricDetailPanel instead of a union across branches.
export type FunnelRecord = {
  id: string;
  primary: string;
  detail: string;
  date: string | null;
  cashCents: number | null;
};

export const buildFunnelRecordColumns = (
  money: (c: number) => string,
): DetailColumn<FunnelRecord>[] => [
  { key: "primary", label: "Record", render: (r) => r.primary },
  { key: "detail", label: "Detail", render: (r) => r.detail },
  {
    key: "date",
    label: "Date",
    render: (r) => (r.date ? new Date(r.date).toLocaleDateString() : "—"),
  },
  {
    key: "cash",
    label: "Cash",
    align: "right",
    render: (r) => (r.cashCents == null ? "—" : money(r.cashCents)),
  },
];

export type PaceStats = {
  monthCash: number;
  projection: number;
  dayOfMonth: number;
  daysInMonth: number;
  dailyPace: number;
  fxIncomplete?: boolean;
};

/** Month-end pace, in a "tall" bento cell alongside the cash hero — relocated
 * from the old standalone PaceCard (same monthCash/projection/dailyPace/progress
 * values, vertical layout to fit the 1x2 span). */
export const TARGET_STATUS_TONE: Record<string, string> = {
  ahead: "text-[color:var(--color-success)]",
  on_pace: "text-[color:var(--color-success)]",
  behind: "text-[color:var(--color-warning)]",
  at_risk: "text-destructive",
  no_target: "text-muted-foreground",
  insufficient_data: "text-muted-foreground",
};

// Shape of the active-clients + plan join below.
export type ActiveTierRow = {
  id: string;
  payment_plan: boolean | null;
  installments_remaining: number | null;
  installment_amount_cents: number | null;
  contract_value_cents: number | null;
  offer_payment_plan_id: string | null;
  leads: { ticket_tier: string | null } | null;
  offer_payment_plans: {
    cadence: string | null;
    offers: { pricing_type: string | null } | null;
  } | null;
};

export type DashboardPeriod = Awaited<ReturnType<typeof fetchPeriod>>;

// Level 3/4 detail-panel state — same click-any-metric pattern the rep
// dashboards use (MetricDetailPanel + Derivation), scoped to whichever
// funnel stage or attribution content row was clicked.
export type HubDetailSelection =
  | { kind: "funnel"; index: number }
  | { kind: "attribution"; contentId: string; label: string }
  | { kind: "disqualified" };

// Revenue by Source — top channels (grouped by platform) for the selected
// attribution model, replacing the old "Money-origin flow" path panel with
// a compact executive summary. Uses the same canonical paths + cash/revenue
// maps as attributionRows above (never a second attribution engine) via the
// shared aggregateCashByPlatform helper. Platform is resolved off the same
// contentMeta lookup the per-content table already builds (content_pieces
// join via content_metrics) — no new query. Attribution strength per
// channel is the modal (most common) evidence.strength across that
// channel's own paths — read off each path, never recomputed.
export type SourceStrength = "high" | "medium" | "low" | "unknown";
