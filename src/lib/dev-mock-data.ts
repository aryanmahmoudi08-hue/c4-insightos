/**
 * Canned data for Dev Bypass mode (see `enableDevBypass` in `use-auth.tsx`).
 * The bypass user was never issued a real Supabase session, so any direct-from-browser
 * `supabase.from(...)` call against DEV_BYPASS_ORG_ID comes back RLS-empty. The main
 * dashboard hub and its Traffic/Rep/Client bands special-case `devBypass` and render this
 * instead of an all-zero shell. Dev-only — never imported outside a devBypass branch.
 */
import { scaleMockPeriod, type MockPeriod } from "@/lib/mock-period";

import type { MechanismKey } from "@/lib/content-mechanisms";
import { addWeights, emptyWeights, scoreText } from "@/lib/content-mechanisms";
import type { WeeklyReport } from "@/lib/weekly-report.server";
import { computeDisqualified, disqualifiedLeadCount } from "@/lib/disqualification";
import { buildMyNumbers, datesBetween } from "@/lib/my-numbers";
import type { BoardSegment } from "./crm-board";

export const DEV_BYPASS_ORG_ID = "aaaaaaaa-0000-4000-8000-000000000001";

export const DEV_BYPASS_ORG = {
  org_id: DEV_BYPASS_ORG_ID,
  role: "admin",
  additional_roles: [] as string[],
  organizations: { id: DEV_BYPASS_ORG_ID, name: "Dev Workspace (Mock)", slug: "dev-bypass" },
};

const pct = (n: number, d: number) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : null);

type Period = MockPeriod;

const MOCK_CURR: Period = {
  cash: 4_250_000,
  paymentsCash: 3_000_000,
  callsCash: 1_250_000,
  setterCash: 0,
  newLeads: 46,
  totalCalls: 24,
  showed: 18,
  offers: 14,
  closed: 8,
  contractValue: 9_600_000,
  views: 184_000,
  contentLeads: 22,
};

const MOCK_PREV: Period = {
  cash: 3_650_000,
  paymentsCash: 2_600_000,
  callsCash: 1_050_000,
  setterCash: 0,
  newLeads: 39,
  totalCalls: 20,
  showed: 15,
  offers: 11,
  closed: 6,
  contractValue: 7_800_000,
  views: 151_000,
  contentLeads: 18,
};

/** Smooth upward-trending series with light noise, seeded so it doesn't jitter between renders. */
function mockSeries(
  from: string,
  to: string,
  targetCash: number,
  targetLeads: number,
  targetViews: number,
  targetRevenue: number,
) {
  const days = Math.max(
    1,
    Math.min(60, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400e3) + 1),
  );
  const fromTime = new Date(from).getTime();
  let seed = 42;
  const rand = () => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(fromTime + i * 86400e3).toISOString().slice(5, 10);
    // Rising through the period but averaging 1, so the days add up to
    // about the period total.
    const trend = 0.5 + (i + 0.5) / days;
    const wobble = 0.6 + rand() * 0.8;
    const calls = Math.round((targetLeads / days) * 0.5 * wobble);
    const showed = Math.round(calls * 0.75);
    const offers = Math.round(showed * 0.8);
    const closed = Math.round(offers * (0.4 + rand() * 0.3));
    return {
      d,
      cash: Math.round((targetCash / days) * trend * wobble),
      leads: Math.round((targetLeads / days) * wobble),
      views: Math.round((targetViews / days) * wobble),
      calls,
      showed,
      offers,
      closed,
      // Tracks the period's revenue total, so the daily bars add up to
      // roughly the headline figure rather than an unrelated number.
      contractValue: Math.round((targetRevenue / days) * (0.4 + rand() * 1.2)),
    };
  });
}

// Row-level fixtures backing the funnel's Leads/Booked/Showed/Offers/
// Disqualified/Closed stages and their drilldowns (dashboard.tsx's
// funnelPanel/disqualifiedPanel expect `curr.leadRows`/`curr.callRows` —
// under real Supabase these are the actual query results; under Dev Bypass
// there was previously nothing here at all, so every drilldown showed "No
// records in range" even though the stage counts were non-zero). Every
// count below is derived FROM these rows (via the same canonical
// disqualifiedLeadCount/computeDisqualified used everywhere else), never a
// second, independently-typed number — and every aggregate in MOCK_CURR
// that these rows must reconcile with (newLeads: 46, totalCalls: 24,
// showed: 18, offers: 14, closed: 8) is reproduced exactly below.
// Deterministic (index-based), no Math.random().
const MOCK_LEAD_SOURCES = [
  "Meta Ads",
  "Instagram",
  "TikTok",
  "YouTube",
  "Referral / Partner",
  "Direct / Organic",
] as const;
const MOCK_FUNNEL_LEAD_NAMES = [
  "Priya Anand",
  "Devon Marsh",
  "Elena Cruz",
  "Marcus Webb",
  "Sofia Ricci",
  "Owen Dalton",
  "Nina Kowalski",
  "Tariq Osei",
  "Grace Lindqvist",
  "Jamal Whitfield",
] as const;
const MOCK_CALL_CLOSER_NAMES = ["Jordan Blake", "Sam Rivera", "Casey Nguyen"] as const;

const MOCK_LEAD_ROW_COUNT = 46; // matches MOCK_CURR.newLeads
const MOCK_CALL_ROW_COUNT = 24; // matches MOCK_CURR.totalCalls
// Leads disqualified directly on the lead record (a rep editing the
// Leads pipeline stage, no call involved) — the last 5 leads.
const DQ_LEAD_INDEX_START = MOCK_LEAD_ROW_COUNT - 5;
// One additional call-linked disqualification (the Closer's EOD/Log Call
// "DQ" path) on a lead that isn't already disqualified above, proving the
// two paths dedupe by lead rather than double-counting.
const DQ_CALL_INDEX = 20;

export const MOCK_LEAD_ROWS = Array.from({ length: MOCK_LEAD_ROW_COUNT }, (_, i) => {
  const name = MOCK_FUNNEL_LEAD_NAMES[i % MOCK_FUNNEL_LEAD_NAMES.length];
  const isDisqualified = i >= DQ_LEAD_INDEX_START;
  return {
    id: `mock-lead-${i}`,
    full_name: `${name} ${i}`,
    email: `${name.toLowerCase().replace(/\s+/g, ".")}${i}@demo.example`,
    source_platform: MOCK_LEAD_SOURCES[i % MOCK_LEAD_SOURCES.length],
    source_campaign: null as string | null,
    created_at: new Date(Date.now() - (MOCK_LEAD_ROW_COUNT - i) * 43_200_000).toISOString(),
    status: isDisqualified ? "disqualified" : "new",
    assigned_setter_id: null as string | null,
  };
});

export const MOCK_CALL_ROWS = Array.from({ length: MOCK_CALL_ROW_COUNT }, (_, i) => {
  const lead = MOCK_LEAD_ROWS[i];
  const showed = i < MOCK_CURR.showed;
  const offerMade = i < MOCK_CURR.offers;
  const closed = i < MOCK_CURR.closed;
  const isDqCall = i === DQ_CALL_INDEX;
  return {
    id: `mock-call-${i}`,
    lead_id: lead.id,
    status: isDqCall ? "disqualified" : closed ? "closed" : "booked",
    closer_name: MOCK_CALL_CLOSER_NAMES[i % MOCK_CALL_CLOSER_NAMES.length],
    scheduled_for: new Date(Date.now() - (MOCK_CALL_ROW_COUNT - i) * 43_200_000).toISOString(),
    created_at: new Date(Date.now() - (MOCK_CALL_ROW_COUNT - i) * 43_200_000).toISOString(),
    lead_email: lead.email,
    cash_collected_cents: closed ? 500_000 + i * 10_000 : 0,
    showed,
    offer_made: offerMade,
    closed,
  };
});

// The one canonical disqualification computation, fed by the rows above —
// never a separately-typed/duplicated count.
const MOCK_DISQUALIFIED = disqualifiedLeadCount(MOCK_LEAD_ROWS, MOCK_CALL_ROWS);
const MOCK_DISQUALIFIED_UNATTRIBUTED = computeDisqualified(
  MOCK_LEAD_ROWS,
  MOCK_CALL_ROWS,
).unattributed;
// Prior-period disqualified count for the funnel's own prior-stage bar —
// no row-level backing needed (only the current period's rows ever feed a
// drilldown), just a plausible, deterministic prior value.
const MOCK_PREV_DISQUALIFIED = 4;

const MOCK_FUNNEL = [
  { stage: "Views", value: MOCK_CURR.views, conv: null as string | null },
  { stage: "Leads", value: MOCK_CURR.newLeads, conv: pct(MOCK_CURR.newLeads, MOCK_CURR.views) },
  {
    stage: "Booked",
    value: MOCK_CURR.totalCalls,
    conv: pct(MOCK_CURR.totalCalls, MOCK_CURR.newLeads),
  },
  { stage: "Showed", value: MOCK_CURR.showed, conv: pct(MOCK_CURR.showed, MOCK_CURR.totalCalls) },
  { stage: "Offers", value: MOCK_CURR.offers, conv: pct(MOCK_CURR.offers, MOCK_CURR.showed) },
  // Disqualification can happen at any point in the pipeline, not one fixed
  // linear step downstream of Offers — same reasoning as fetchPeriod's real
  // funnel array (src/components/dashboard/dashboard-shared.ts), so no conversion % here.
  { stage: "Disqualified", value: MOCK_DISQUALIFIED, conv: null as string | null },
  { stage: "Closed", value: MOCK_CURR.closed, conv: pct(MOCK_CURR.closed, MOCK_CURR.offers) },
];

const MOCK_CLOSERS = [
  { name: "Jordan Blake", calls: 9, closes: 4, cash: 2_100_000, revenue: 4_800_000 },
  { name: "Sam Rivera", calls: 7, closes: 3, cash: 1_450_000, revenue: 3_300_000 },
  { name: "Casey Nguyen", calls: 5, closes: 1, cash: 520_000, revenue: 1_200_000 },
];

const MOCK_SETTERS = [
  { name: "Taylor Brooks", sets: 14, closes: 5, cash: 1_850_000, revenue: 4_200_000 },
  { name: "Morgan Lee", sets: 11, closes: 3, cash: 980_000, revenue: 2_250_000 },
  { name: "Alex Kim", sets: 8, closes: 2, cash: 610_000, revenue: 1_400_000 },
];

const MOCK_ALERTS = [
  {
    id: "mock-alert-1",
    severity: "warning",
    title: "Show rate dipped below 70% this week",
    created_at: new Date().toISOString(),
  },
  {
    id: "mock-alert-2",
    severity: "info",
    title: "3 leads have gone 5+ days without a follow-up",
    created_at: new Date(Date.now() - 86400e3).toISOString(),
  },
];

const MOCK_INSIGHTS = [
  {
    id: "mock-insight-1",
    module: "content",
    confidence: 0.82,
    created_at: new Date().toISOString(),
    title: "Authority-hook reels are outperforming lifestyle content 2:1",
    body: "Reels tagged with an authority hook + social-proof CTA are converting to qualified calls at roughly 2x the rate of lifestyle-angle posts over this range.",
  },
  {
    id: "mock-insight-2",
    module: "sales",
    confidence: 0.71,
    created_at: new Date(Date.now() - 3600e3).toISOString(),
    title: "Price objection is the top reason for no-close on shown calls",
    body: "Price is logged as the primary objection on the largest share of shown-but-not-closed calls this period — consider a pre-call ROI asset.",
  },
];

const MOCK_CONTENT_ATTRIBUTION = [
  {
    content_id: "mock-content-1",
    cash_collected_cents: 850_000,
    leads_generated: 12,
    closes: 3,
    views: 42_000,
    content_pieces: { title: "The $50K Month Breakdown", platform: "Reel" },
  },
  {
    content_id: "mock-content-2",
    cash_collected_cents: 610_000,
    leads_generated: 9,
    closes: 2,
    views: 31_500,
    content_pieces: { title: "Why Most Coaches Undercharge", platform: "YouTube Short" },
  },
  {
    content_id: "mock-content-3",
    cash_collected_cents: 340_000,
    leads_generated: 7,
    closes: 1,
    views: 18_200,
    content_pieces: { title: "Client Win: 0 to $20K in 90 Days", platform: "Story Sequence" },
  },
];

export function mockDashboardStats(from: string, to: string) {
  // Scaled to the selected range. MOCK_CURR/MOCK_PREV are authored for a
  // 30-day window, and handing the same object back for every range is what
  // made the date chips look dead — Today, 30d and All time all rendered the
  // identical $42,500 / 46 leads / 8 closes.
  const curr = scaleMockPeriod(MOCK_CURR, from, to);
  const prev = scaleMockPeriod(MOCK_PREV, from, to);
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const dayOfMonth = now.getDate();
  const monthCash = Math.round((MOCK_CURR.cash / 14) * dayOfMonth);
  const dailyPace = dayOfMonth > 0 ? monthCash / dayOfMonth : 0;

  return {
    // curr/prev carry the same disqualified/disqualifiedUnattributed/
    // leadRows/callRows fields the real fetchPeriod() returns (dashboard.tsx
    // reads them via `c = stats?.curr`) — previously absent here entirely,
    // which is why every funnel drilldown showed "No records in range" and
    // the Disqualified stage had nothing to render.
    curr: {
      ...curr,
      disqualified: MOCK_DISQUALIFIED,
      disqualifiedUnattributed: MOCK_DISQUALIFIED_UNATTRIBUTED,
      leadRows: MOCK_LEAD_ROWS,
      callRows: MOCK_CALL_ROWS,
    },
    prev: {
      ...prev,
      disqualified: MOCK_PREV_DISQUALIFIED,
      disqualifiedUnattributed: 0,
      leadRows: [] as typeof MOCK_LEAD_ROWS,
      callRows: [] as typeof MOCK_CALL_ROWS,
    },
    series: mockSeries(from, to, curr.cash, curr.newLeads, curr.views, curr.contractValue),
    closers: MOCK_CLOSERS,
    setters: MOCK_SETTERS,
    funnel: MOCK_FUNNEL,
    alerts: MOCK_ALERTS,
    insights: MOCK_INSIGHTS,
    contentAttribution: MOCK_CONTENT_ATTRIBUTION,
    pace: { monthCash, projection: dailyPace * daysInMonth, dayOfMonth, daysInMonth, dailyPace },
  };
}

/**
 * `contentDemandFn` is `requireSupabaseAuth`-gated, so it 401s under Dev Bypass and the
 * Conversion Mechanism / Variation cards on Generate > Content never get a `pct` to render.
 * This mirrors `DemandResult` from `content-signals.server.ts` (not imported directly —
 * that file pulls in `supabaseAdmin` and other server-only code that can't ship to the client).
 */
export function mockContentDemand(): {
  mix: Record<MechanismKey, number>;
  insufficientData: boolean;
  totalWeight: number;
  minTotalWeight: number;
  weights: Record<MechanismKey, number>;
  drivers: {
    source: string;
    detail: string;
    mechanism: MechanismKey;
    weight: number;
    id?: string;
  }[];
  counts: { faq: number; setter_calls: number; intakes: number; reels: number };
  evidence: {
    faq: { id: string; title: string; detail: string }[];
    setter_calls: { id: string; title: string; detail: string }[];
    intakes: { id: string; title: string; detail: string }[];
    reels: { id: string; title: string; detail: string }[];
  };
} {
  return {
    mix: { educational: 35, credibility: 30, authoritative: 15, relatability: 20 },
    insufficientData: false,
    totalWeight: 160,
    minTotalWeight: 15,
    weights: { educational: 42, credibility: 36, authoritative: 18, relatability: 24 },
    drivers: [
      {
        source: "FAQ clicks",
        detail: '"Does this actually work?" · 38 clicks',
        mechanism: "credibility",
        weight: 76,
        id: "mock-faq-1",
      },
      {
        source: "Setting call",
        detail: 'Jordan Blake · 2026-08-04 · "I\'ve tried this before"',
        mechanism: "educational",
        weight: 12,
        id: "mock-setter-1",
      },
      {
        source: "Onboarding intake",
        detail: 'Decision moment: "saw the exact system breakdown"',
        mechanism: "educational",
        weight: 9,
        id: "mock-intake-1",
      },
    ],
    counts: { faq: 6, setter_calls: 14, intakes: 9, reels: 21 },
    evidence: {
      faq: [
        {
          id: "mock-faq-1",
          title: '"Does this actually work?"',
          detail: "38 interactions · tagged credibility",
        },
        {
          id: "mock-faq-2",
          title: '"How long until I see results?"',
          detail: "22 interactions · tagged educational",
        },
        {
          id: "mock-faq-3",
          title: '"What makes you different from other coaches?"',
          detail: "17 interactions · tagged authoritative",
        },
        {
          id: "mock-faq-4",
          title: '"Is this a good fit for beginners?"',
          detail: "14 interactions",
        },
        {
          id: "mock-faq-5",
          title: '"Can I see a real client result?"',
          detail: "11 interactions · tagged credibility",
        },
        { id: "mock-faq-6", title: '"What\'s the time commitment?"', detail: "6 interactions" },
      ],
      setter_calls: [
        {
          id: "mock-setter-1",
          title: "Jordan Blake",
          detail: '2026-08-04 · tagged educational · "I\'ve tried this before"',
        },
        {
          id: "mock-setter-2",
          title: "Priya Nair",
          detail:
            '2026-08-06 · tagged credibility · "Not sure this actually works for someone like me"',
        },
        {
          id: "mock-setter-3",
          title: "Marcus Webb",
          detail:
            '2026-08-09 · tagged authoritative · "Why should I trust you over the other program?"',
        },
        ...Array.from({ length: 11 }, (_, i) => ({
          id: `mock-setter-${i + 4}`,
          title: ["Dana Kim", "Alex Torres", "Sam Okafor"][i % 3],
          detail: `2026-08-${String(10 + i).padStart(2, "0")} · call signal logged`,
        })),
      ],
      intakes: [
        {
          id: "mock-intake-1",
          title: "Intake · 2026-08-05",
          detail: 'Decision moment: "saw the exact system breakdown"',
        },
        ...Array.from({ length: 8 }, (_, i) => ({
          id: `mock-intake-${i + 2}`,
          title: `Intake · 2026-08-${String(6 + i).padStart(2, "0")}`,
          detail: "Decision moment logged during onboarding",
        })),
      ],
      reels: Array.from({ length: 21 }, (_, i) => ({
        id: `mock-reel-${i + 1}`,
        title: (["educational", "credibility", "authoritative", "relatability"] as const)[i % 4],
        detail: `${["instagram", "tiktok", "youtube"][i % 3]} · posted 2026-08-${String((i % 28) + 1).padStart(2, "0")}`,
      })),
    },
  };
}

/** Mirrors WeeklyCheck from content-signals.server.ts (not imported directly,
 * same server-only-code reason as mockContentDemand above). */
export function mockWeeklyContentCheck(): {
  per: Record<
    string,
    {
      count: number;
      dms: number;
      calls: number;
      cash: number;
      views: number;
      withMetrics: number;
      pieces?: { id: string; platform: string; posted_at: string | null }[];
    }
  >;
  reels: number;
  missing: MechanismKey[];
  untracked: number;
  best: MechanismKey | null;
  worst: MechanismKey | null;
  worstDiagnosis: { label: string; detail: string; verdictsSampled: number } | null;
  total: number;
} {
  const zero = { count: 0, dms: 0, calls: 0, cash: 0, views: 0, withMetrics: 0, pieces: [] };
  return {
    per: {
      educational: {
        count: 2,
        dms: 4,
        calls: 1,
        cash: 0,
        views: 3400,
        withMetrics: 2,
        pieces: [
          { id: "mock-week-edu-1", platform: "instagram", posted_at: "2026-09-10" },
          { id: "mock-week-edu-2", platform: "youtube", posted_at: "2026-09-12" },
        ],
      },
      credibility: {
        count: 3,
        dms: 11,
        calls: 3,
        cash: 250000,
        views: 5200,
        withMetrics: 3,
        pieces: [
          { id: "mock-week-cred-1", platform: "tiktok", posted_at: "2026-09-09" },
          { id: "mock-week-cred-2", platform: "instagram", posted_at: "2026-09-11" },
          { id: "mock-week-cred-3", platform: "youtube", posted_at: "2026-09-13" },
        ],
      },
      authoritative: {
        count: 1,
        dms: 2,
        calls: 0,
        cash: 0,
        views: 1100,
        withMetrics: 1,
        pieces: [{ id: "mock-week-auth-1", platform: "linkedin", posted_at: "2026-09-14" }],
      },
      relatability: { count: 0, dms: 0, calls: 0, cash: 0, views: 0, withMetrics: 0, pieces: [] },
      untagged: zero,
    },
    reels: 5,
    missing: ["relatability"],
    untracked: 1,
    best: "credibility",
    worst: "authoritative",
    worstDiagnosis: {
      label: "Not enough data",
      detail:
        "[MOCK] Not enough data to compare this mechanism's reel posts yet — 1 posted, need at least 6 with metrics logged to compare against its own baseline.",
      verdictsSampled: 1,
    },
    total: 6,
  };
}

export function mockHubMetrics() {
  return {
    dials: 640,
    connections: 148,
    contacted: 210,
    qualified: 76,
    linksSent: 54,
    visits: 3_200,
    plays: 2_100,
    viewers: 1_780,
    engagement: 61.4,
    apps: 46,
    leads: 46,
    completion: 0.78,
    quality: 3.9,
    precallWatched: 28,
    booked: 24,
    showed: 18,
    closed: 8,
    wins: 32,
    financialWins: 9,
    winCash: 1_450_000,
    avgEnergy: 7.2,
    activeClients: 14,
    avgHealth: 78,
    dialSpark: [64, 71, 58, 82, 90, 77, 95],
    visitSpark: [280, 310, 295, 340, 402, 388, 420],
    playSpark: [180, 205, 190, 230, 268, 250, 290],
    appSpark: [4, 6, 5, 7, 9, 6, 9],
  };
}

/** Raw application-submission rows for the Main Hub's "App → Booked" rate —
 * confirmed real bug: reusing `mockLeads()` (a fixed 12-row roster built for
 * the Leads page's own preview) as the denominator against `mockCalls()`'s
 * 65 booked rows produced a nonsense 541.7% rate — two unrelated mocks at
 * unrelated scales divided against each other. Sized here (90 rows) to be
 * genuinely comparable to `mockCalls()`'s booked total so the ratio reads as
 * a believable rate, not coupled to the Leads roster's count. */
export function mockApplicationRows() {
  const now = Date.now();
  return Array.from({ length: 90 }, (_, i) => ({
    created_at: new Date(now - (i % 12) * 86400e3 - (i % 6) * 3600e3).toISOString(),
    application_data: {},
    intent_score: 0,
    priority: null as string | null,
    precall_video_watched: i % 3 === 0,
  }));
}

/** Raw org-wide `setter_activity`-shaped rows (dials/connections/contacted/
 * qualified/links sent) for the Main Hub's Rep Efficiency band — real
 * day-bucketed rows (not a pre-aggregated total) so `dailySeries`/
 * `seriesRatePoints` can build genuine per-day rate trend lines under Dev
 * Bypass, same as `mockCalls()` already does for the rep dashboards. */
export function mockRepEfficiencyRows() {
  const now = Date.now();
  return Array.from({ length: 7 }, (_, i) => {
    const dials = 70 + i * 6 + (i % 3) * 4;
    const connections = Math.round(dials * (0.19 + (i % 4) * 0.015));
    const leads_contacted = Math.round(connections * 1.3);
    const qualified_convos = Math.round(leads_contacted * (0.32 + (i % 3) * 0.03));
    const links_sent = Math.round(qualified_convos * 1.6);
    return {
      activity_date: new Date(now - (6 - i) * 86400e3).toISOString().slice(0, 10),
      dials,
      connections,
      leads_contacted,
      qualified_convos,
      links_sent,
    };
  });
}

/** Raw `daily_wins`-shaped rows for the Main Hub's Client Momentum band. */
export function mockDailyWinsRows() {
  const now = Date.now();
  const types = [
    ["mindset"],
    ["financial"],
    ["mindset", "financial"],
    ["habit"],
    ["financial"],
    ["mindset"],
    ["habit", "financial"],
  ];
  return Array.from({ length: 7 }, (_, i) => ({
    win_date: new Date(now - (6 - i) * 86400e3).toISOString().slice(0, 10),
    win_types: types[i % types.length],
    financial_amount_cents: types[i % types.length].includes("financial") ? 40_000 + i * 15_000 : 0,
    energy_score: 6 + (i % 4),
  }));
}

/* ------------------------------------------------------------------ *
 * Phase 3 — module-level mock data for ContentOS, CopyOS, Sales
 * Tracking, Rep Efficiency and Client DNA visualizers under Dev Bypass.
 * ------------------------------------------------------------------ */

const MOCK_HOOKS = [
  {
    title: "The $50K Month Breakdown",
    platform: "reel",
    mechanism: "educational" as MechanismKey,
    variation: "value",
    views: 84_200,
    retention: 61,
    leads: 22,
    cash: 1_240_000,
  },
  {
    title: "Why Most Coaches Undercharge",
    platform: "youtube_short" as const,
    mechanism: "authoritative" as MechanismKey,
    variation: "industry_leader",
    views: 52_800,
    retention: 48,
    leads: 14,
    cash: 610_000,
  },
  {
    title: "Client Win: 0 to $20K in 90 Days",
    platform: "story_sequence" as const,
    mechanism: "credibility" as MechanismKey,
    variation: "case_study",
    views: 31_500,
    retention: 71,
    leads: 18,
    cash: 980_000,
  },
  {
    title: "POV: Meeting Your Mentor After a Year",
    platform: "reel" as const,
    mechanism: "authoritative" as MechanismKey,
    variation: "attention_lifestyle",
    views: 44_100,
    retention: 39,
    leads: 6,
    cash: 0,
  },
  {
    title: "How I Went From Broke to $40K/mo",
    platform: "reel" as const,
    mechanism: "relatability" as MechanismKey,
    variation: "storytelling",
    views: 67_900,
    retention: 58,
    leads: 19,
    cash: 720_000,
  },
  {
    title: "The Exact DM Script That Books Calls",
    platform: "carousel" as const,
    mechanism: "educational" as MechanismKey,
    variation: "problem_solution",
    views: 28_300,
    retention: 55,
    leads: 11,
    cash: 340_000,
  },
];

export function mockContentPieces() {
  const now = Date.now();
  return MOCK_HOOKS.map((h, i) => ({
    id: `mock-piece-${i}`,
    title: h.title,
    platform: h.platform,
    hook: h.title,
    angle: "proof" as const,
    posted_at: new Date(now - (i + 1) * 2 * 86400e3).toISOString(),
    url: null,
    funnel_stage: "tof",
    body: `${h.title} — mock transcript for dev bypass preview.`,
    pipeline_status: i < 4 ? "posted" : i === 4 ? "ready_to_post" : "in_review",
    mechanism: h.mechanism,
    variation: h.variation,
    content_metrics: [
      {
        views: h.views,
        likes: Math.round(h.views * 0.04),
        leads_generated: h.leads,
        closes: Math.round(h.leads * 0.25),
        cash_collected_cents: h.cash,
        hook_retention_pct: h.retention,
      },
    ],
  }));
}

export function mockContentFunnel() {
  return { views: 308_800, leads: 90, calls: 34, closes: 12, cash: 3_890_000 };
}

/** Content Pipeline board fixture (Draft -> Posted), dev-bypass only. The
 * real contentPipelineFn requires a Bearer token Dev Bypass never has (see
 * content-pipeline.server.ts), so this fills the same shape directly —
 * deterministic, never touches Supabase. Spans all 5 pipeline_status
 * columns (mockContentPieces() above only ever produces posted/
 * ready_to_post/in_review) so the Kanban board has something in every
 * column during preview. */
export function mockContentPipeline() {
  const now = Date.now();
  const rows = [
    {
      title: "The $50K Month Breakdown",
      platform: "reel",
      source_platform: "Instagram",
      status: "posted",
      stage: "tof",
    },
    {
      title: "Why Most Coaches Undercharge",
      platform: "youtube_short",
      source_platform: "YouTube",
      status: "posted",
      stage: "mof",
    },
    {
      title: "Client Win: 0 to $20K in 90 Days",
      platform: "story_sequence",
      source_platform: "Instagram",
      status: "ready_to_post",
      stage: "bof",
    },
    {
      title: "POV: Meeting Your Mentor After a Year",
      platform: "reel",
      source_platform: "Instagram",
      status: "approved",
      stage: "tof",
    },
    {
      title: "How I Went From Broke to $40K/mo",
      platform: "reel",
      source_platform: "TikTok",
      status: "in_review",
      stage: "mof",
    },
    {
      title: "The Exact DM Script That Books Calls",
      platform: "carousel",
      source_platform: "Instagram",
      status: "draft",
      stage: "tof",
    },
  ];
  return rows.map((r, i) => ({
    id: `mock-pipeline-${i}`,
    title: r.title,
    platform: r.platform,
    source_platform: r.source_platform,
    hook: `${r.title} — hook line for dev preview.`,
    body: `${r.title} — mock transcript for dev bypass preview.`,
    cta: "DM the word GROWTH to get the framework.",
    funnel_stage: r.stage,
    angle: "proof",
    topic: null as string | null,
    pipeline_status: r.status,
    scheduled_date:
      r.status === "ready_to_post" ? new Date(now + 2 * 86400e3).toISOString().slice(0, 10) : null,
    scheduled_time: r.status === "ready_to_post" ? "18:00" : null,
    post_format: r.status === "ready_to_post" ? "short_form" : null,
    repurpose_plan: null as string | null,
    voice_notes: null as string | null,
    why_it_works: null as string | null,
    posting_instructions: null as string | null,
  }));
}

/** Aggregate Stories card fixture (story_slides + slide_metrics), dev-bypass
 * only — deterministic numbers standing in for what a couple of tracked
 * story sequences would look like. See content-command-center.tsx's Stories
 * AvailabilityCard. */
export function mockStoriesSummary() {
  return {
    sequencesTracked: 2,
    totalSlides: 9,
    totalViews: 18_400,
    totalExits: 2_760,
    avgExitRatePct: 15,
    totalTapsForward: 6_100,
    totalTapsBack: 540,
    totalReplies: 88,
    totalLinkClicks: 214,
  };
}

/** Top revenue-driving content paths, for the Attribution page's Sankey +
 * table preview — reuses MOCK_HOOKS' real title/platform/views/leads/cash,
 * closes derived as a plausible ~20% of leads (this mock has no separate
 * closes field, unlike leads/cash which are already tracked per hook). */
export function mockAttributionPaths() {
  return MOCK_HOOKS.map((h, i) => ({
    id: `mock-path-${i}`,
    title: h.title,
    platform: h.platform,
    views: h.views,
    leads: h.leads,
    closes: Math.round(h.leads * 0.2),
    cash: h.cash,
  })).filter((p) => p.cash > 0 || p.leads > 0);
}

/** Traffic page's per-channel breakdown preview — already fully computed
 * (not raw rows), since the real page derives this by cross-referencing 4
 * separate tables (traffic_sources/leads/calls/clients); shaped the same,
 * used as a fallback only when the real (RLS-empty under devBypass) result
 * comes back empty. */
export function mockTrafficBreakdown() {
  const rows = [
    {
      id: "mock-src-1",
      name: "Instagram Reels",
      category: "organic",
      leads: 62,
      closeRate: 24.2,
      avgDeal: 5800,
      ltvExtra: 1200,
    },
    {
      id: "mock-src-2",
      name: "Meta Ads",
      category: "paid",
      leads: 38,
      closeRate: 15.8,
      avgDeal: 6200,
      ltvExtra: 400,
    },
    {
      id: "mock-src-3",
      name: "YouTube Long",
      category: "organic",
      leads: 21,
      closeRate: 33.3,
      avgDeal: 7100,
      ltvExtra: 1800,
    },
    {
      id: "mock-src-4",
      name: "Referral",
      category: "referral",
      leads: 14,
      closeRate: 42.9,
      avgDeal: 6500,
      ltvExtra: 2400,
    },
    {
      id: "mock-src-5",
      name: "Email List",
      category: "email",
      leads: 9,
      closeRate: 22.2,
      avgDeal: 5400,
      ltvExtra: 600,
    },
  ];
  return rows.map((r) => {
    const clients = Math.round(r.leads * (r.closeRate / 100));
    const revenue = clients * r.avgDeal + r.ltvExtra * clients;
    const revenuePerLead = r.leads ? Math.round(revenue / r.leads) : 0;
    return {
      id: r.id,
      name: r.name,
      category: r.category,
      isActive: true,
      trackingUrl: null as string | null,
      leads: r.leads,
      clients,
      closeRate: r.closeRate,
      avgDeal: r.avgDeal,
      ltv: r.ltvExtra * clients,
      revenue,
      revenuePerLead,
      score: Number((r.closeRate * (r.avgDeal / 100000)).toFixed(2)),
    };
  });
}

/** Deterministic Traffic platform-first hierarchy fixture (Platform -> Format
 * -> Content/Campaign), matching TrafficHierarchy from traffic-hierarchy.ts.
 * Dev-bypass only — the real page always fires real queries and only falls
 * back to this when the real (RLS-empty under devBypass) result is empty,
 * same pattern mockTrafficBreakdown() above already established. */
export function mockTrafficHierarchy() {
  const metrics = (
    leads: number,
    qualifiedLeads: number,
    bookings: number,
    shows: number,
    closes: number,
    contractedCents: number,
    collectedCents: number,
  ) => ({ leads, qualifiedLeads, bookings, shows, closes, contractedCents, collectedCents });

  const platforms = [
    {
      platform: "Instagram",
      metrics: metrics(84, 52, 30, 24, 14, 812_000, 780_000),
      formats: [
        {
          format: "reel",
          formatLabel: "Reels",
          metrics: metrics(58, 36, 20, 16, 9, 520_000, 500_000),
          content: [
            {
              key: "mock-content-1",
              label: "The $50K Month Breakdown",
              funnelStage: "tof" as const,
              mechanism: "educational" as const,
              variation: "value",
              metrics: metrics(34, 22, 12, 10, 6, 340_000, 330_000),
            },
            {
              key: "mock-content-4",
              label: "How I Went From Broke to $40K/mo",
              funnelStage: "mof" as const,
              mechanism: "relatability" as const,
              variation: "storytelling",
              metrics: metrics(24, 14, 8, 6, 3, 180_000, 170_000),
            },
          ],
        },
        {
          format: "story_sequence",
          formatLabel: "Story Sequences",
          metrics: metrics(16, 10, 6, 5, 3, 180_000, 170_000),
          content: [
            {
              key: "mock-content-3",
              label: "Client Win: 0 to $20K in 90 Days",
              funnelStage: "bof" as const,
              mechanism: "credibility" as const,
              variation: "case_study",
              metrics: metrics(16, 10, 6, 5, 3, 180_000, 170_000),
            },
          ],
        },
        {
          format: "carousel",
          formatLabel: "Carousels",
          metrics: metrics(10, 6, 4, 3, 2, 112_000, 110_000),
          content: [
            {
              key: "mock-content-6",
              label: "The Exact DM Script That Books Calls",
              funnelStage: "tof" as const,
              mechanism: "educational" as const,
              variation: "value",
              metrics: metrics(10, 6, 4, 3, 2, 112_000, 110_000),
            },
          ],
        },
      ],
    },
    {
      platform: "YouTube",
      metrics: metrics(29, 16, 9, 7, 4, 268_000, 250_000),
      formats: [
        {
          format: "youtube_short",
          formatLabel: "YouTube Shorts",
          metrics: metrics(29, 16, 9, 7, 4, 268_000, 250_000),
          content: [
            {
              key: "mock-content-2",
              label: "Why Most Coaches Undercharge",
              funnelStage: "mof" as const,
              mechanism: "authoritative" as const,
              variation: "industry_leader",
              metrics: metrics(29, 16, 9, 7, 4, 268_000, 250_000),
            },
          ],
        },
      ],
    },
    {
      platform: "Meta Ads",
      metrics: metrics(38, 19, 12, 8, 5, 298_000, 240_000),
      formats: [
        {
          format: "unknown",
          formatLabel: "Unidentified",
          metrics: metrics(38, 19, 12, 8, 5, 298_000, 240_000),
          content: [
            {
              key: "q3-retarget",
              label: "q3-retarget",
              funnelStage: "unknown" as const,
              mechanism: null,
              variation: null,
              metrics: metrics(38, 19, 12, 8, 5, 298_000, 240_000),
            },
          ],
        },
      ],
    },
    {
      platform: "Unknown / Unattributed",
      metrics: metrics(11, 3, 1, 1, 0, 0, 0),
      formats: [
        {
          format: "unknown",
          formatLabel: "Unidentified",
          metrics: metrics(11, 3, 1, 1, 0, 0, 0),
          content: [
            {
              key: "unattributed",
              label: "Unattributed",
              funnelStage: "unknown" as const,
              mechanism: null,
              variation: null,
              metrics: metrics(11, 3, 1, 1, 0, 0, 0),
            },
          ],
        },
      ],
    },
  ];

  const totals = platforms.reduce(
    (sum, p) => ({
      leads: sum.leads + p.metrics.leads,
      qualifiedLeads: sum.qualifiedLeads + p.metrics.qualifiedLeads,
      bookings: sum.bookings + p.metrics.bookings,
      shows: sum.shows + p.metrics.shows,
      closes: sum.closes + p.metrics.closes,
      contractedCents: sum.contractedCents + p.metrics.contractedCents,
      collectedCents: sum.collectedCents + p.metrics.collectedCents,
    }),
    metrics(0, 0, 0, 0, 0, 0, 0),
  );

  return { platforms, totals, unattributedLeads: 11 };
}

/** mechanism (row) x variation-slot (col: "Var 1" / "Var 2") avg views, for the ContentOS heatmap. */
export function mockVariationHeatmap() {
  return {
    rows: ["Educational", "Credibility", "Authoritative", "Relatability"],
    cols: ["Var 1", "Var 2"],
    data: [
      [56_400, 28_300],
      [31_500, 19_800],
      [44_100, 22_600],
      [67_900, 24_200],
    ],
  };
}

const MOCK_LEAD_NAMES = [
  "Jordan Ellis",
  "Sam Whitfield",
  "Casey Nguyen",
  "Morgan Blake",
  "Taylor Reyes",
  "Alex Kim",
  "Riley Sanders",
  "Drew Callahan",
  "Jamie Ortiz",
  "Avery Chen",
  "Peyton Marsh",
  "Quinn Fischer",
];

/** Real vocab, matching leads.tsx's STATUS_OPTIONS / PIPELINE_STAGES / PRIORITY_OPTIONS. */
export function mockLeads() {
  // Real lead_status enum values (supabase/migrations/20260518151934_...sql)
  // — not this route's own STATUS_OPTIONS/BUCKET_STATUSES vocabulary, which
  // writes/matches values the real column can never contain (see
  // src/lib/lead-pipeline.ts's header comment for the full explanation).
  const statuses = [
    "dm_received",
    "qualified",
    "pre_call_assets_sent",
    "call_booked",
    "showed",
    "closed",
    "disqualified",
    "follow_up",
    "no_show",
    "ghosted",
  ];
  const stages = ["cold", "warm", "hot", "diamond", ""];
  const priorities = ["diamond", "high", "normal", "normal", "low"];
  const tagPool = [["referral"], ["cold-dm"], ["webinar", "high-intent"], [], ["past-client"]];
  const now = Date.now();
  return MOCK_LEAD_NAMES.map((name, i) => ({
    id: `mock-lead-${i}`,
    full_name: name,
    email: `${name.toLowerCase().replace(" ", ".")}@example.com`,
    handle: `@${name.split(" ")[0].toLowerCase()}`,
    phone: i % 3 === 0 ? `(555) ${100 + i}-${1000 + i * 7}` : null,
    status: statuses[i % statuses.length],
    pipeline_stage: stages[i % stages.length],
    priority: priorities[i % priorities.length],
    precall_video_watched: i % 2 === 0,
    intent_score: 60 + (i % 4) * 10,
    engagement_score: 50 + (i % 5) * 8,
    estimated_close_probability: 20 + (i % 6) * 12,
    source_connector: ["instagram", "youtube", "referral"][i % 3],
    first_touch_content_id: null,
    qualification_notes: null,
    // Answers keyed like the semantic-ref form in mockTypeformDefinition();
    // every third lead left blank, as a partial or pre-form lead would be.
    application_data:
      i % 3 === 2
        ? {}
        : {
            experience: ["None", "Under 1 year", "1–3 years"][i % 3],
            work_school: ["Working full-time", "In school", "Self-employed"][i % 3],
            focus: ["Day trading", "Swing trading", "Long-term investing"][i % 3],
            goal: ["$5k/mo", "$10k/mo", "$25k+/mo"][i % 3],
            income: ["$2–4k", "$4–8k", "$8k+"][i % 3],
            capital: ["$1–3k", "$3–5k", "$5k+"][i % 3],
            credit: ["650–700", "700–750", "750+"][i % 3],
            time: ["5–10 hrs", "10–20 hrs", "20+ hrs"][i % 3],
            commitment: String(7 + (i % 4)),
          },
    notes: null,
    created_at: new Date(now - i * 18 * 3600e3).toISOString(),
    tags: tagPool[i % tagPool.length],
  }));
}

const MOCK_CLOSER_SCORECARD = [
  { name: "Jordan Blake", booked: 22, showed: 17, offers: 15, closes: 9, cash: 4_850_000 },
  { name: "Sam Rivera", booked: 18, showed: 13, offers: 11, closes: 6, cash: 3_120_000 },
  { name: "Casey Nguyen", booked: 14, showed: 9, offers: 7, closes: 3, cash: 1_450_000 },
  { name: "Morgan Lee", booked: 11, showed: 8, offers: 6, closes: 4, cash: 1_980_000 },
];

/**
 * Raw per-call rows shaped exactly like closer.tsx's `calls` query — from these, the route's
 * own real aggregation logic (scorecard, KPI totals, objection stats, activity heatmap) derives
 * correctly, rather than mocking every downstream memo separately.
 */
export function mockCalls() {
  const rows: Array<Record<string, unknown>> = [];
  const now = Date.now();
  const objectionPool = [
    "Price too high",
    "Need to talk to spouse",
    "Tried something similar before",
    "Not enough time",
    "Not sure it'll work for me",
  ];
  let id = 0;
  for (const c of MOCK_CLOSER_SCORECARD) {
    for (let i = 0; i < c.booked; i++) {
      const showedRow = i < c.showed;
      const offerRow = showedRow && i < c.offers;
      const closedRow = offerRow && i < c.closes;
      const dayOffset = i % 12;
      rows.push({
        id: `mock-call-${id++}`,
        scheduled_for: new Date(now - dayOffset * 86400e3 - (i % 5) * 3600e3).toISOString(),
        status: closedRow ? "closed" : showedRow ? "completed" : "scheduled",
        showed: showedRow,
        offer_made: offerRow,
        closed: closedRow,
        contract_value_cents: closedRow ? 1_200_000 : 0,
        cash_collected_cents: closedRow ? Math.round(c.cash / c.closes) : 0,
        deposit_cents: offerRow && !closedRow ? 50_000 : 0,
        call_summary: null,
        recording_url: null,
        closer_name: c.name,
        lead_email: null,
        time_to_close_seconds: closedRow ? 2400 + (i % 4) * 300 : null,
        key_moment: null,
        leads: null,
      });
    }
  }
  return rows;
}

export function mockCallObjectionStats() {
  return mockObjections();
}

/** Matches closer.tsx's `scorecard` useMemo shape exactly. */
export function mockCloserScorecard() {
  return MOCK_CLOSER_SCORECARD.map((c) => ({
    name: c.name,
    booked: c.booked,
    showed: c.showed,
    closes: c.closes,
    showRate: c.booked ? (c.showed / c.booked) * 100 : 0,
    closeRate: c.showed ? (c.closes / c.showed) * 100 : 0,
    offerToClose: c.offers ? (c.closes / c.offers) * 100 : 0,
    cash: c.cash,
    avgDeal: c.closes ? c.cash / c.closes : 0,
  })).sort((a, b) => b.cash - a.cash);
}

/** closer (row) x weekday (col) call-volume heatmap, for the Rep Efficiency activity grid. */
export function mockRepActivityHeatmap() {
  return {
    rows: MOCK_CLOSER_SCORECARD.map((c) => c.name),
    cols: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    data: [
      [5, 6, 4, 7, 5, 2, 0],
      [4, 5, 5, 4, 6, 1, 0],
      [3, 4, 2, 3, 4, 1, 0],
      [2, 3, 3, 2, 3, 0, 0],
    ],
  };
}

export function mockObjections() {
  return [
    { objection: "Price too high", count: 14, resolved_pct: 62 },
    { objection: "Need to talk to spouse", count: 9, resolved_pct: 44 },
    { objection: "Tried something similar before", count: 7, resolved_pct: 71 },
    { objection: "Not enough time", count: 6, resolved_pct: 38 },
    { objection: "Not sure it'll work for me", count: 5, resolved_pct: 55 },
  ];
}

/**
 * Client DNA tab — a full `copy_clients` row, shaped exactly like the real table
 * (see `_authenticated.copy.tsx`'s `ClientsTab`), so the real edit form and the
 * Phase 3 positioning/parameter visualizers both render populated, not empty.
 */
export function mockClientDNA() {
  return {
    id: "mock-client-1",
    display_name: "Dev Workspace Client",
    niche: "High-ticket coaching for gym owners",
    bio: "Ex-collegiate athlete turned 7-figure gym consultant. Known for blunt, no-fluff systems talk and heavy proof-first content.",
    location: "Austin, TX",
    age: 34,
    avatar_url: null,
    instagram_handle: "@devworkspaceclient",
    instagram_followers: 84_000,
    tiktok_handle: "@devworkspaceclient",
    tiktok_followers: 41_000,
    youtube_handle: "DevWorkspaceClient",
    youtube_subscribers: 12_500,
    business_stage: "Scaling · $40K/mo",
    monthly_revenue_cents: 4_000_000,
    offer_price_cents: 500_000,
    content_pillars: "Systems over hustle, proof over promises, owner operator lifestyle",
    goals: "Hit $75K/mo, hire a second closer, cut personal call load in half",
    dream_outcome: "A fully delegated $150K/mo coaching business run 10 hrs/week",
    proof_assets:
      "37 client case studies, $2.1M in verified client results, Stripe dashboard screenshots",
    sacred_cows: '"Hustle 24/7" culture, hiding prices, fake urgency',
    competitors: "Generic fitness-business gurus with no real operating experience",
    voice_transcripts:
      "Mock transcript excerpt for dev bypass preview — short, blunt sentences, leads with a number, closes with a direct CTA.",
    notes: "Dev bypass mock client — safe to edit, never persisted (no real Supabase session).",
    offer_details: {
      promise: "Double net profit in 90 days",
      mechanism: "The Operator System",
      price: "$5,000",
      objections: ["I've tried other coaches", "Not sure I have time"],
    },
    avatar_research: {
      dreams: "Freedom from the gym floor",
      fears: "Being seen as a fraud",
      suspicions: "That coaching is just upsells",
      past_failures: "Burned $12K on a generic mastermind",
      enemies: "Hustle-culture influencers",
    },
    voice_fingerprint: {
      tone: "direct",
      sentence_length: "short",
      signature_moves: ["leads with a number", "names the objection before the reader does"],
    },
  };
}

/* ------------------------------------------------------------------ *
 * Phase 4 — AI-generation mocks for Dev Bypass. Every requireSupabaseAuth
 * -gated AI call 401s under dev bypass (no real session), so each UI call
 * site short-circuits to one of these instead of hitting the server fn.
 * Shapes are copied exactly from each real server fn's return type.
 * ------------------------------------------------------------------ */

const AI_DELAY_MS = 550;
/** Small realistic "thinking" delay so the loading state is visibly exercised, not skipped. */
export function withMockDelay<T>(value: T, ms = AI_DELAY_MS): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

/** C4 Sentinel has no real Supabase session under dev-bypass to call the
 * real askSentinelFn (auth-gated), so this stands in for the whole
 * ask→tool-select→ground→answer loop client-side. It mirrors
 * MOCK_CURR/MOCK_CLOSERS/MOCK_SETTERS/MOCK_ALERTS so replies cite the exact
 * same numbers the rest of dev-bypass shows — but it must also mirror the
 * REAL askSentinel()'s actual behavior (real tool routing per question,
 * real per-timeframe numbers, an honest "don't have that" for things no
 * tool covers) or this mock actively misrepresents whether Sentinel works.
 * A prior version of this function fell through to one fixed reply for
 * anything that wasn't "alert"/"client"/"content" — including corrected
 * follow-ups — which is exactly the bug this rewrite fixes. */
export function mockSentinelReply(question: string): { reply: string; toolsUsed: string[] } {
  const q = question.toLowerCase();
  const pct = (curr: number, prev: number) =>
    prev > 0 ? `${(((curr - prev) / prev) * 100).toFixed(0)}%` : "n/a";

  if (/\balert/.test(q)) {
    return {
      reply: `You have ${MOCK_ALERTS.length} open alerts: ${MOCK_ALERTS.map((a) => `"${a.title}"`).join(" and ")}. Both are unacknowledged as of now.`,
      toolsUsed: ["get_open_alerts"],
    };
  }
  if (/\b(client|risk|renewal)/.test(q)) {
    return {
      reply:
        "1 active client is flagged at-risk: renewal within the configured window with no conversation started yet.",
      toolsUsed: ["list_at_risk_clients"],
    };
  }
  if (/\b(content|mix|mechanism)/.test(q)) {
    return {
      reply:
        "Content mix this range: Educational 35%, Credibility 30%, Relatability 20%, Authoritative 15% — total signal weight is above the insufficient-data floor, so this mix is a real, confident read.",
      toolsUsed: ["get_content_mix"],
    };
  }

  // Topics no tool in this app covers yet — an honest gap, not a guess.
  if (/\b(cac|roas|ad spend|ad-spend|churn|ltv|lifetime value|profit margin|burn rate)\b/.test(q)) {
    return {
      reply:
        "I don't have that — cost/spend data isn't tracked in this workspace yet (that's the Money Layer project, not built), so I can't compute CAC, ROAS, churn, or margin. I can tell you cash collected, calls, content, clients, or alerts.",
      toolsUsed: [],
    };
  }

  // A specific rep mentioned by name.
  const allReps = [...MOCK_CLOSERS, ...MOCK_SETTERS];
  const mentionedRep = allReps.find(
    (r) => q.includes(r.name.toLowerCase()) || q.includes(r.name.split(" ")[0].toLowerCase()),
  );
  if (mentionedRep) {
    const isCloser = MOCK_CLOSERS.some((c) => c.name === mentionedRep.name);
    const cash = `$${(mentionedRep.cash / 100).toLocaleString()}`;
    return {
      reply: isCloser
        ? `${mentionedRep.name} has closed ${(mentionedRep as (typeof MOCK_CLOSERS)[number]).closes} deals for ${cash} collected this week (${(mentionedRep as (typeof MOCK_CLOSERS)[number]).calls} calls taken).`
        : `${mentionedRep.name} has ${(mentionedRep as (typeof MOCK_SETTERS)[number]).sets} sets and ${cash} collected this week, with ${mentionedRep.closes} of those sets closing.`,
      toolsUsed: ["get_weekly_snapshot"],
    };
  }

  // Explicit timeframe cues — each maps to a genuinely different (not just
  // relabeled) number, same as the real get_cash_and_calls_for_range tool
  // would return for a different range.
  if (/\b(24 hours?|today|yesterday)\b/.test(q)) {
    const todayCash = Math.round(MOCK_CURR.cash / 6.5); // proportional slice of the weekly figure, not the weekly figure itself
    return {
      reply: `In the last 24 hours: $${(todayCash / 100).toLocaleString()} collected, ${Math.max(1, Math.round(MOCK_CURR.totalCalls / 6))} calls booked. That's a single day's slice of this week's $${(MOCK_CURR.cash / 100).toLocaleString()} total, not the weekly figure.`,
      toolsUsed: ["get_cash_and_calls_for_range"],
    };
  }
  if (/\bmonth\b/.test(q)) {
    const monthCash = MOCK_CURR.cash * 3 + Math.round(MOCK_CURR.cash * 0.4);
    return {
      reply: `Month to date: $${(monthCash / 100).toLocaleString()} collected, ${MOCK_CURR.totalCalls * 3} calls booked — a running total across the full month, distinct from this week's $${(MOCK_CURR.cash / 100).toLocaleString()}.`,
      toolsUsed: ["get_cash_and_calls_for_range"],
    };
  }

  return {
    reply: `This week: $${(MOCK_CURR.cash / 100).toLocaleString()} collected (up ${pct(MOCK_CURR.cash, MOCK_PREV.cash)} vs prior period), ${MOCK_CURR.totalCalls} calls booked, ${MOCK_CURR.closed} closed. Top closer is ${MOCK_CLOSERS[0].name} at $${(MOCK_CLOSERS[0].cash / 100).toLocaleString()}.`,
    toolsUsed: ["get_weekly_snapshot"],
  };
}

export function mockContentCoaching() {
  return {
    summary:
      "Strong hook, but the payoff lands too late — most of the drop-off happens before the proof shows up.",
    strengths: [
      "Pattern-interrupt opener holds attention past the 3s mark",
      "Concrete number in the first line builds instant credibility",
    ],
    improvements: [
      "Cut the 6-second setup and open directly on the result",
      "Add on-screen text restating the hook at the 5s mark to recapture skimmers",
      "Tighten the CTA — it's currently two competing asks",
    ],
    next_hook_ideas: [
      '"I made $18K from one story sequence — here\'s the exact one"',
      '"Nobody tells you this about high-ticket DMs..."',
      '"3 seconds of this cost me $40K to learn"',
    ],
  };
}

export function mockContentClassification() {
  return {
    hook: "I made $18K last week from a single story sequence.",
    angle: "proof",
    funnel_stage: "MOF",
    rationale:
      "Opens on a specific, verifiable result (proof angle) and teaches the mechanism mid-video, positioning it as consideration-stage content.",
  };
}

/** Structured AI Bottleneck Read fixture for Content Command Center's
 * migrated Content Signals section — matches BottleneckReadResult
 * (content-taxonomy.ts), the structured schema analyzeContentSystem() now
 * returns in place of its old markdown blob. Dev-bypass only. */
export function mockBottleneckRead() {
  return {
    status: "ok" as const,
    insights: [
      {
        finding:
          "[MOCK] Educational Reels are converting to booked calls at roughly 2x the rate of Authoritative content this window, but Authoritative is underposted relative to FAQ demand.",
        supportingData:
          'Educational: 2 pieces, 4 DMs, 1 call booked. Authoritative: 1 piece, 2 DMs, 0 calls booked. FAQ clicks skew credibility (38 clicks on "Does this actually work?").',
        whyItMatters:
          "The mechanism most likely to convert is being posted least relative to what buyers are actually asking about — that's a direct lever on booked-call volume.",
        recommendedAction:
          "Add one more Authoritative reel this week using the industry-leader POV angle to close the gap.",
        confidence: "medium" as const,
        sampleSize: "6 posts this week, 1 tagged authoritative",
        relevantRecords: ["The $50K Month Breakdown", "Why Most Coaches Undercharge"],
        attributionLimitations: "Not applicable",
      },
      {
        finding:
          "[MOCK] Relatability had zero posts this week despite being 20% of the recommended mix.",
        supportingData:
          "0 of 6 posts this week tagged relatability; recommended mix target is 20%.",
        whyItMatters:
          "A fully missing category means that segment of demand signal is going unanswered.",
        recommendedAction:
          "Schedule one storytelling or personality-angle piece before the week closes.",
        confidence: "high" as const,
        sampleSize: "6 posts logged this week, 0 tagged relatability",
        relevantRecords: [],
        attributionLimitations: "Not applicable",
      },
    ],
  };
}

export function mockGeneratedCopy(copyType: string) {
  return {
    output: `[MOCK — Dev Bypass, no live AI key] Generated ${copyType.replace(/_/g, " ")}.

HOOK: You don't have a traffic problem. You have a "nobody trusts me yet" problem.

BODY: Most people chasing more leads are actually one trust signal away from the calls they already have converting. Here's the exact system that fixed this for a client in 14 days — no extra spend, no new content style, just closing the trust gap between the DM and the deposit.

WHY THIS WORKS:
- Opens on a reframe that pattern-interrupts the reader's assumption
- Names the real bottleneck (trust, not volume) before offering the fix
- Ends on a low-friction, curiosity-driven CTA

Add ANTHROPIC_API_KEY to replace this with a live generation.`,
  };
}

export function mockCopyReview() {
  return {
    score: 78,
    big_domino:
      "The reader has to believe their bottleneck is trust, not traffic — everything else follows from that one belief.",
    strengths: [
      "Hook pattern-interrupts the reader's default assumption",
      "Proof is specific (14 days, named mechanism) not vague",
    ],
    weaknesses: [
      "CTA is soft — doesn't name the next concrete step",
      "Middle section restates the hook instead of building on it",
    ],
    line_edits: [
      {
        line: "You don't have a traffic problem.",
        fix: "Keep — strong reframe opener, don't touch it.",
      },
      {
        line: "Here's the exact system that fixed this",
        fix: 'Name the system or give it a label — "exact system" is doing no work on its own.',
      },
    ],
    rewrite_suggestion:
      '[MOCK] Tighten the CTA to a single, named next step (e.g. "DM me SYSTEM") and cut the restated middle paragraph.',
  };
}

export function mockAngles() {
  return {
    angles: [
      {
        trigger: "fears",
        hook: "What if the reason you're not closing has nothing to do with your offer?",
        big_domino: "The prospect fears the problem is unfixable, not that the price is too high.",
      },
      {
        trigger: "past_failures",
        hook: "I burned $12K on a mastermind that taught me nothing. Here's what actually worked.",
        big_domino: "Positions this offer as different from every past disappointment.",
      },
      {
        trigger: "dreams",
        hook: "This is what a fully delegated $150K/mo coaching business actually looks like week to week.",
        big_domino: "Makes the dream outcome feel concrete and reachable, not theoretical.",
      },
      {
        trigger: "enemies",
        hook: "Generic business coaches will never tell you this.",
        big_domino: "Names a shared enemy, building in-group trust before the pitch.",
      },
    ],
  };
}

export function mockVoiceFingerprint() {
  return {
    avg_sentence_length: "short (8-14 words)",
    opening_patterns: [
      "Leads with a specific number",
      "Opens on a reframe or contrarian statement",
    ],
    transition_phrases: ["Here's the thing —", "Which means —", "So here's what actually happened"],
    overused_words: ["literally", "exact", "system"],
    never_uses: ["corporate jargon", 'hedging language ("maybe", "kind of")'],
    emotional_temperature: "direct and high-energy, never apologetic",
    common_analogies: ["gym/training metaphors", "operator vs. hustler framing"],
    closing_patterns: [
      "Ends on a single named next step",
      "Closes with a blunt one-liner, not a recap",
    ],
  };
}

export function mockDailyWinsInsight() {
  return {
    insight: `## Momentum snapshot
[MOCK — Dev Bypass] Energy and consistency are trending up this window, with wins compounding week over week rather than stalling.

## Double down (green)
- Students logging financial wins are also the ones hitting their stated needle-mover 4+ days in a row — the accountability loop is working.
- Morning check-ins correlate with higher energy scores across the cohort.

## Bottlenecks (red)
- 3 students have repeated the same blocker for 3+ consecutive days without escalation.
- Energy scores under 5 cluster on Mondays — worth a lighter Monday check-in format.

## Save-call radar
Sam R. — blocker "no time to post" repeated 4 days running. Open the call with: "What's actually eating the time you'd spend posting?"`,
  };
}

export function mockCalendarStatus() {
  return { ok: true, error: null as string | null };
}

export function mockFaqVideos() {
  return [
    {
      id: "mock-faq-1",
      title: '"Is this a scam?"',
      question: "How do I know this actually works and isn't a scam?",
      video_url: "https://example.com/faq/trust",
      wistia_video_id: null,
      mechanism: "credibility",
      clicks: 340,
      plays: 288,
      avg_watch_pct: 71,
      active: true,
      notes: null,
    },
    {
      id: "mock-faq-2",
      title: '"How is this different?"',
      question: "What makes this different from every other coach?",
      video_url: "https://example.com/faq/different",
      wistia_video_id: null,
      mechanism: "authoritative",
      clicks: 210,
      plays: 165,
      avg_watch_pct: 58,
      active: true,
      notes: null,
    },
    {
      id: "mock-faq-3",
      title: '"Will this work for me?"',
      question: "I'm not like your other clients — will this actually work for my situation?",
      video_url: "https://example.com/faq/relatable",
      wistia_video_id: null,
      mechanism: "relatability",
      clicks: 175,
      plays: 140,
      avg_watch_pct: 64,
      active: true,
      notes: null,
    },
    {
      id: "mock-faq-4",
      title: '"What\'s the actual process?"',
      question: "What does the day-to-day process actually look like?",
      video_url: "https://example.com/faq/process",
      wistia_video_id: null,
      mechanism: "educational",
      clicks: 96,
      plays: 80,
      avg_watch_pct: 52,
      active: true,
      notes: null,
    },
  ];
}

export function mockPreCloseSummary() {
  return {
    summary:
      "[MOCK — Dev Bypass] The conversation started from a story-sequence DM after the prospect saw a case study post. Their stated pain was inconsistent lead flow despite posting daily. The main objection was price relative to a past bad experience with a generic coach, which the setter pre-handled by naming the difference up front. Intent shifted noticeably after a proof screenshot was shared mid-conversation. They committed after the call once the payment plan option was offered.",
    raw: { call_count: 2, message_count: 14, generated_at: new Date(0).toISOString() },
  };
}

export function mockLeadInsights() {
  return {
    bottlenecks: [
      {
        title: "Follow-up gap on warm leads",
        body: "[MOCK] Several leads go 3+ days without a follow-up after the first qualifying DM.",
        recommendation: "Set a 24h follow-up SLA for qualified leads.",
      },
      {
        title: "Pre-call video watch rate is low",
        body: "[MOCK] Under half of booked leads watch the pre-call video before their call.",
        recommendation: "Send the video link a second time 2 hours before the call.",
      },
    ],
    double_down: [
      {
        title: "Diamond-tagged leads close at 2x rate",
        body: "[MOCK] Leads flagged diamond priority convert noticeably better than average.",
        recommendation: "Tighten the diamond-tagging criteria and route them to your top closer.",
      },
    ],
    priority_leads: [
      {
        name: "Jordan Ellis",
        reason: "[MOCK] High intent score + watched pre-call video + diamond priority",
      },
      {
        name: "Casey Nguyen",
        reason: "[MOCK] Re-engaged after 5 days silent, asked about pricing directly",
      },
    ],
    sampleSize: 12,
  };
}

export function mockVslInsights() {
  return {
    headline:
      "[MOCK] Strong opening retention, but a sharp drop-off right before the offer reveal.",
    bottlenecks: [
      {
        title: "Drop-off before the price reveal",
        body: "Roughly a third of viewers exit in the 60 seconds before price is shown.",
        recommendation: "Move a proof stack earlier to sustain intent through the price reveal.",
        evidence: "pct_75_reached vs pct_90_reached across the last 4 snapshots",
        confidence: 0.6,
      },
    ],
    double_down: [
      {
        title: "Hook retention above account average",
        body: "First 15 seconds hold significantly better than your other VSLs.",
        recommendation: "Reuse this exact opening structure on the next VSL.",
        evidence: "pct_25_reached trend across snapshots",
        confidence: 0.55,
      },
    ],
    drop_off_moments: [
      {
        timestamp: "2:14",
        why: "Transition into mechanism explanation runs long without a pattern interrupt.",
        confidence: 0.5,
      },
    ],
    largest_leak: {
      stage: "75% -> 90% watched",
      why: "The steepest proportional drop across the last 4 snapshots.",
      recommendation: "Test moving the proof stack earlier, ahead of the price reveal.",
      confidence: 0.6,
    },
    snapshotCount: 4,
  };
}

export function mockTranscriptLines() {
  return [
    { t: 0, text: "[MOCK transcript — Dev Bypass, no live AI key]" },
    { t: 4, text: "This is a placeholder transcript line so the UI has something to render." },
    { t: 9, text: "Paste a real transcript to replace this." },
  ];
}

export function mockIntakeInsights() {
  return {
    bottlenecks: [
      {
        title: "Price hesitation shows up repeatedly",
        body: "[MOCK] Multiple intakes mention weighing the price against past bad experiences.",
        recommendation: "Add a payment-plan callout earlier in the sales sequence.",
      },
    ],
    double_down: [
      {
        title: "Proof content is the top-cited reason for joining",
        body: "[MOCK] Case-study style content is the most-mentioned first touchpoint across intakes.",
        recommendation: "Increase case-study post frequency.",
      },
    ],
    sampleSize: 9,
  };
}

/** One placeholder body per slide, matching the requested count exactly — for story-sequence AI generation. */
export function mockStorySequenceSlides(count: number): string[] {
  return Array.from(
    { length: count },
    (_, i) =>
      `[MOCK — Dev Bypass] Slide ${i + 1} body copy would appear here. Add ANTHROPIC_API_KEY to generate this slide for real.`,
  );
}

/** Matches clients.tsx's ClientRow shape — populates the roster so its pre-close-summary AI action is reachable under Dev Bypass. */
export function mockClients() {
  const now = Date.now();
  return [
    {
      id: "mock-client-1",
      lead_id: null,
      full_name: "Jordan Ellis",
      email: "jordan.ellis@example.com",
      phone: null,
      offer_name: "Operator System",
      start_date: new Date(now - 40 * 86400e3).toISOString().slice(0, 10),
      contract_value_cents: 500_000,
      invested_to_date_cents: 250_000,
      expected_next_payment_cents: 125_000,
      expected_next_payment_date: new Date(now + 14 * 86400e3).toISOString().slice(0, 10),
      payment_plan: true,
      installments_remaining: 2,
      installment_amount_cents: 125_000,
      status: "active",
      health_score: 82,
      renewal_date: new Date(now + 21 * 86400e3).toISOString().slice(0, 10),
      renewal_conv_started: false,
      renewal_stage: "not_started",
      notes: null,
      pre_close_summary: null,
    },
    {
      id: "mock-client-2",
      lead_id: null,
      full_name: "Casey Nguyen",
      email: "casey.nguyen@example.com",
      phone: null,
      offer_name: "Operator System",
      start_date: new Date(now - 120 * 86400e3).toISOString().slice(0, 10),
      contract_value_cents: 500_000,
      invested_to_date_cents: 500_000,
      expected_next_payment_cents: 0,
      expected_next_payment_date: null,
      payment_plan: false,
      installments_remaining: 0,
      installment_amount_cents: 0,
      status: "active",
      health_score: 91,
      renewal_date: new Date(now + 9 * 86400e3).toISOString().slice(0, 10),
      renewal_conv_started: true,
      renewal_stage: "conversation",
      notes: null,
      pre_close_summary:
        "Strong fit from the start — converted off a case-study post, minimal objections.",
    },
    {
      id: "mock-client-3",
      lead_id: null,
      full_name: "Morgan Blake",
      email: "morgan.blake@example.com",
      phone: null,
      offer_name: "Starter Track",
      start_date: new Date(now - 260 * 86400e3).toISOString().slice(0, 10),
      contract_value_cents: 250_000,
      invested_to_date_cents: 250_000,
      expected_next_payment_cents: 0,
      expected_next_payment_date: null,
      payment_plan: false,
      installments_remaining: 0,
      installment_amount_cents: 0,
      status: "at_risk",
      health_score: 38,
      renewal_date: new Date(now - 5 * 86400e3).toISOString().slice(0, 10),
      renewal_conv_started: false,
      renewal_stage: "not_started",
      notes: "Low engagement last 3 weeks.",
      pre_close_summary: null,
    },
    {
      id: "mock-client-4",
      lead_id: null,
      full_name: "Priya Advani",
      email: "priya.advani@example.com",
      phone: null,
      offer_name: "Operator System",
      start_date: new Date(now - 70 * 86400e3).toISOString().slice(0, 10),
      contract_value_cents: 500_000,
      invested_to_date_cents: 125_000,
      expected_next_payment_cents: 125_000,
      expected_next_payment_date: new Date(now - 3 * 86400e3).toISOString().slice(0, 10),
      payment_plan: true,
      installments_remaining: 3,
      installment_amount_cents: 125_000,
      status: "active",
      health_score: 55,
      renewal_date: new Date(now + 90 * 86400e3).toISOString().slice(0, 10),
      renewal_conv_started: false,
      renewal_stage: "not_started",
      notes: "Card on file declined twice this cycle.",
      pre_close_summary: null,
    },
    {
      id: "mock-client-5",
      lead_id: null,
      full_name: "Devon Ashworth",
      email: "devon.ashworth@example.com",
      phone: null,
      offer_name: "Starter Track",
      start_date: new Date(now - 200 * 86400e3).toISOString().slice(0, 10),
      contract_value_cents: 250_000,
      invested_to_date_cents: 125_000,
      expected_next_payment_cents: 125_000,
      expected_next_payment_date: new Date(now - 25 * 86400e3).toISOString().slice(0, 10),
      payment_plan: true,
      installments_remaining: 1,
      installment_amount_cents: 125_000,
      status: "at_risk",
      health_score: 30,
      renewal_date: new Date(now + 40 * 86400e3).toISOString().slice(0, 10),
      renewal_conv_started: false,
      renewal_stage: "not_started",
      notes: "Installment 25 days past due, no response to outreach.",
      pre_close_summary: null,
    },
  ];
}

/** Real schedule rows derived from mockClients()'s own payment-plan fields
 * via the same generatePaymentSchedule() the production path uses — so a
 * plain (non-demo) Dev Bypass session can exercise payment-plan/analytics UI
 * without inventing a second, disconnected fixture. One installment per
 * mock client is force-marked "paid"/"failed" so recovery-queue and
 * analytics states are visible without a real payments table. */
export function mockPaymentScheduleItems() {
  const clients = mockClients();
  const rows: Array<{
    id: string;
    client_id: string;
    due_date: string;
    amount_cents: number;
    status: string;
    payment_id: string | null;
  }> = [];
  for (const c of clients) {
    if (!c.payment_plan || !c.installments_remaining) continue;
    const cursor = c.expected_next_payment_date
      ? new Date(`${c.expected_next_payment_date}T00:00:00`)
      : new Date();
    for (let i = 0; i < c.installments_remaining; i++) {
      const dueDate = new Date(cursor);
      dueDate.setMonth(dueDate.getMonth() + i);
      const isPastDue = dueDate.getTime() < Date.now();
      const isFirstPaidInstallment = i === 0 && c.id === "mock-client-1";
      rows.push({
        id: `mock-schedule-${c.id}-${i}`,
        client_id: c.id,
        due_date: isFirstPaidInstallment
          ? new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10)
          : dueDate.toISOString().slice(0, 10),
        amount_cents: c.installment_amount_cents ?? 0,
        status: isFirstPaidInstallment
          ? "paid"
          : i === 0 && c.id === "mock-client-4"
            ? "failed"
            : isPastDue
              ? "overdue"
              : "scheduled",
        payment_id: isFirstPaidInstallment ? "mock-payment-1" : null,
      });
    }
  }
  return rows;
}

/** Real payment rows for the same mockClients() scenarios — kept small (one
 * paid/failed/refunded example each) so payment-analytics rates have a
 * genuine, non-empty sample under plain Dev Bypass rather than showing
 * "not enough data" everywhere. */
/** Processor/payment-type fields deliberately mixed — some rows fully
 * logged, some (mock-payment-5) with no processor at all — so the Payments
 * module's Dev Bypass path honestly exercises the "Not logged" empty state
 * instead of implying every payment is always fully classified. */
export function mockPayments() {
  const now = Date.now();
  return [
    {
      id: "mock-payment-1",
      client_id: "mock-client-1",
      amount_cents: 125_000,
      status: "paid",
      collected_at: new Date(now - 30 * 86400e3).toISOString(),
      currency: "USD",
      processor: "whop",
      payment_type: "installment",
      failure_reason: null,
      product_name: "Ascend Mentorship — 3 pay",
      payment_method: "card",
    },
    {
      id: "mock-payment-2",
      client_id: "mock-client-2",
      amount_cents: 500_000,
      status: "paid",
      collected_at: new Date(now - 118 * 86400e3).toISOString(),
      currency: "USD",
      processor: "wise",
      payment_type: "pif",
      failure_reason: null,
    },
    {
      id: "mock-payment-3",
      client_id: "mock-client-4",
      amount_cents: 125_000,
      status: "failed",
      collected_at: new Date(now - 3 * 86400e3).toISOString(),
      currency: "USD",
      processor: "fanbasis",
      payment_type: "installment",
      failure_reason: "Card declined — insufficient funds (logged by team, not processor-sourced)",
    },
    {
      id: "mock-payment-4",
      client_id: "mock-client-2",
      amount_cents: 50_000,
      status: "refunded",
      collected_at: new Date(now - 60 * 86400e3).toISOString(),
      currency: "USD",
      processor: "paypal",
      payment_type: "other",
      failure_reason: null,
    },
    {
      id: "mock-payment-5",
      client_id: "mock-client-3",
      amount_cents: 250_000,
      status: "paid",
      collected_at: new Date(now - 260 * 86400e3).toISOString(),
      currency: "USD",
      processor: null,
      payment_type: "pif",
      failure_reason: null,
    },
    {
      id: "mock-payment-6",
      client_id: "mock-client-5",
      amount_cents: 125_000,
      status: "paid",
      collected_at: new Date(now - 200 * 86400e3).toISOString(),
      currency: "USD",
      processor: "stripe",
      payment_type: "deposit",
      failure_reason: null,
    },
    {
      id: "mock-payment-7",
      client_id: "mock-client-1",
      amount_cents: 125_000,
      status: "paid",
      collected_at: new Date(now - 90 * 86400e3).toISOString(),
      currency: "USD",
      processor: "whop",
      payment_type: "pif",
      failure_reason: null,
      product_name: "Ascend Mentorship — PIF",
      payment_method: "klarna",
    },
    // One payment per manual rail (Zapier/ingest only — no webhooks), so the
    // preview shows every processor mark.
    {
      id: "mock-payment-8",
      closer_member_id: "00000000-0000-4000-8000-00000000c101",
      setter_member_id: "00000000-0000-4000-8000-00000000d201",
      client_id: "mock-client-3",
      amount_cents: 40_000,
      status: "paid",
      collected_at: new Date(now - 140 * 86400e3).toISOString(),
      currency: "USD",
      processor: "zelle",
      payment_type: "other",
      failure_reason: null,
    },
    {
      id: "mock-payment-9",
      client_id: "mock-client-5",
      amount_cents: 25_000,
      status: "paid",
      collected_at: new Date(now - 170 * 86400e3).toISOString(),
      currency: "USD",
      processor: "venmo",
      payment_type: "other",
      failure_reason: null,
    },
    {
      id: "mock-payment-10",
      client_id: "mock-client-4",
      amount_cents: 60_000,
      status: "paid",
      collected_at: new Date(now - 190 * 86400e3).toISOString(),
      currency: "USD",
      processor: "etransfer",
      payment_type: "other",
      failure_reason: null,
    },
    {
      id: "mock-payment-11",
      closer_member_id: "00000000-0000-4000-8000-00000000c101",
      setter_member_id: null,
      client_id: "mock-client-2",
      amount_cents: 300_000,
      status: "paid",
      collected_at: new Date(now - 300 * 86400e3).toISOString(),
      currency: "USD",
      processor: "wire",
      payment_type: "other",
      failure_reason: null,
    },
    {
      id: "mock-payment-12",
      closer_member_id: "00000000-0000-4000-8000-00000000c102",
      setter_member_id: "00000000-0000-4000-8000-00000000d202",
      client_id: "mock-client-1",
      amount_cents: 80_000,
      status: "paid",
      collected_at: new Date(now - 220 * 86400e3).toISOString(),
      currency: "USD",
      processor: "bitcoin",
      payment_type: "other",
      failure_reason: null,
    },
    {
      id: "mock-payment-13",
      client_id: "mock-client-5",
      amount_cents: 45_000,
      status: "paid",
      collected_at: new Date(now - 240 * 86400e3).toISOString(),
      currency: "USD",
      processor: "ethereum",
      payment_type: "other",
      failure_reason: null,
    },
    {
      id: "mock-payment-14",
      client_id: "mock-client-3",
      amount_cents: 30_000,
      status: "paid",
      collected_at: new Date(now - 280 * 86400e3).toISOString(),
      currency: "USD",
      processor: "solana",
      payment_type: "other",
      failure_reason: null,
    },
  ];
}

/** Ticket tier per mock client, keyed by offer name — mock-only shorthand
 * (real tier comes from `leads.ticket_tier`, which plain Dev Bypass has no
 * realistic lead graph to join against, same reasoning as menteeAttribution
 * elsewhere in this app). "Operator System" mentees are the high-ticket
 * cohort, "Starter Track" the low-ticket one, purely for this fixture. */
export function mockTicketTierByOffer(): Record<string, "high" | "low"> {
  return { "Operator System": "high", "Starter Track": "low" };
}

export function mockOfferTiers() {
  return [
    { id: "mock-tier-high", key: "high", label: "High Ticket", sort_order: 2 },
    { id: "mock-tier-low", key: "low", label: "Low Ticket", sort_order: 1 },
  ];
}

export function mockOffers() {
  return [
    {
      id: "mock-offer-operator",
      name: "Operator System",
      tier_key: "high",
      pricing_type: "single",
    },
    { id: "mock-offer-starter", name: "Starter Track", tier_key: "low", pricing_type: "single" },
  ];
}

/** Only mock-client-1 is linked to a real catalog plan (source: "catalog"
 * in resolvePlanStructure) — the other payment-plan mentees (4, 5) stay
 * unlinked, which is now the normal case (plans are no longer set up per
 * offer), so their Plan column comes from their own terms. */
export function mockOfferPaymentPlans() {
  return [
    {
      id: "mock-plan-operator-2pay",
      offer_id: "mock-offer-operator",
      label: "2-pay",
      cadence: "monthly",
      installment_amount_cents: 125_000,
      installment_count: 4,
      total_contracted_value_cents: 500_000,
      deposit_cents: 125_000,
    },
  ];
}

/** client_id -> linked offer_payment_plans.id, mock-only stand-in for the
 * real `clients.offer_payment_plan_id` column. */
export function mockClientPlanLinks(): Record<string, string> {
  return { "mock-client-1": "mock-plan-operator-2pay" };
}

/** Mirrors payment_recovery_items — one real failed attempt (matches
 * mock-payment-3) and one real overdue installment (matches mock-client-5's
 * 25-days-past-due note in mockClients()), never invented beyond what those
 * records already say. `provider_execution_status` stays "unavailable"
 * honestly — no live processor is connected in this fixture either. */
export function mockPaymentRecoveryItems() {
  const now = Date.now();
  return [
    {
      id: "mock-recovery-1",
      client_id: "mock-client-4",
      payment_id: "mock-payment-3",
      amount_cents: 125_000,
      due_at: new Date(now - 3 * 86400e3).toISOString(),
      status: "failed",
      owner_id: null,
      next_action: "Retry card or request updated payment method",
      next_action_at: new Date(now + 1 * 86400e3).toISOString(),
      provider_execution_status: "unavailable",
    },
    {
      id: "mock-recovery-2",
      client_id: "mock-client-5",
      payment_id: null,
      amount_cents: 125_000,
      due_at: new Date(now - 25 * 86400e3).toISOString(),
      status: "overdue",
      owner_id: null,
      next_action: "Reach out — 25 days past due, no response",
      next_action_at: new Date(now + 1 * 86400e3).toISOString(),
      provider_execution_status: "unavailable",
    },
  ];
}

/** Mirrors renewal_work_items rows for the same 5 mockClients() scenarios —
 * only the fields MenteeOperationsPanel/the kanban board actually read. */
export function mockRenewalWorkItems() {
  return [
    {
      id: "mock-renewal-1",
      client_id: "mock-client-1",
      owner_id: null,
      next_action: "Send renewal offer",
      next_action_at: null,
      stage: "not_started",
      reason: null,
      risk: "low",
    },
    {
      id: "mock-renewal-2",
      client_id: "mock-client-2",
      owner_id: null,
      next_action: "Confirm start date for next cohort",
      next_action_at: null,
      stage: "conversation",
      reason: null,
      risk: "low",
    },
    {
      id: "mock-renewal-3",
      client_id: "mock-client-3",
      owner_id: null,
      next_action: "Re-engage — no response in 2 weeks",
      next_action_at: null,
      stage: "not_started",
      reason: null,
      risk: "high",
    },
  ];
}

/** kind matches vsl.tsx's VslKind union: "main" | "webinar" | "post_booking". */
export function mockVsls() {
  return [
    {
      id: "mock-vsl-1",
      name: "Main Offer VSL",
      wistia_video_id: "mockwistia1",
      sheet_url: null,
      kind: "main",
      transcript_json: null,
      script: "[MOCK] Opening hook... mechanism reveal... proof stack... offer... close.",
    },
    {
      id: "mock-vsl-2",
      name: "Webinar Replay",
      wistia_video_id: "mockwistia2",
      sheet_url: null,
      kind: "webinar",
      transcript_json: null,
      script: null,
    },
    {
      id: "mock-vsl-3",
      name: "Post-booking Confirmation",
      wistia_video_id: "mockwistia3",
      sheet_url: null,
      kind: "post_booking",
      transcript_json: mockTranscriptLines(),
      script: "[MOCK] Confirmation, expectations, onboarding steps, and next action.",
    },
    {
      id: "mock-testimonial-1",
      name: "Jordan — From inconsistent leads to a predictable pipeline",
      wistia_video_id: "mocktestimonial1",
      sheet_url: null,
      kind: "testimonial",
      transcript_json: [
        { t: 0, text: "[MOCK] Jordan testimonial timeline" },
        { t: 8, text: "The before-and-after became predictable." },
      ],
      script: "[MOCK] Jordan explains the before-and-after, the mechanism, and the result.",
    },
    {
      id: "mock-testimonial-2",
      name: "Casey — First qualified calls in 30 days",
      wistia_video_id: "mocktestimonial2",
      sheet_url: null,
      kind: "testimonial",
      transcript_json: [
        { t: 0, text: "[MOCK] Casey testimonial timeline" },
        { t: 11, text: "The first qualified call arrived in 30 days." },
      ],
      script: "[MOCK] Casey explains the implementation and the first qualified call milestone.",
    },
    {
      id: "mock-testimonial-3",
      name: "Morgan — Turning content into booked conversations",
      wistia_video_id: "mocktestimonial3",
      sheet_url: null,
      kind: "testimonial",
      transcript_json: [
        { t: 0, text: "[MOCK] Morgan testimonial timeline" },
        { t: 14, text: "Content became a repeatable acquisition channel." },
      ],
      script: "[MOCK] Morgan explains how content became a repeatable acquisition channel.",
    },
  ];
}

export function mockVslSnapshots(vslId: string) {
  const now = Date.now();
  const variant = [...vslId].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 140;
  return Array.from({ length: 6 }, (_, i) => ({
    id: `mock-snap-${vslId}-${i}`,
    vsl_id: vslId,
    org_id: "mock-org",
    captured_at: new Date(now - (5 - i) * 86400e3).toISOString(),
    total_plays: 680 + variant + i * 120,
    unique_viewers: 480 + Math.round(variant * 0.7) + i * 90,
    play_rate: 38 + (variant % 18) + i * 1.5,
    avg_percent_watched: 34 + (variant % 20) + i * 2,
    page_loads: 1200 + variant * 2 + i * 150,
    engagement_json: null,
    video_name: null,
    source: "csv",
    pct_25_reached: 380 + variant + i * 60,
    pct_50_reached: 300 + Math.round(variant * 0.8) + i * 45,
    pct_75_reached: 220 + Math.round(variant * 0.6) + i * 30,
    pct_90_reached: 170 + Math.round(variant * 0.4) + i * 20,
    pct_100_reached: 120 + Math.round(variant * 0.3) + i * 15,
    cta_clicks: 60 + Math.round(variant * 0.2) + i * 8,
    cta_click_rate: null,
    rewatches: null,
    skips: null,
    referrer: null,
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    device: null,
    embed_location: null,
    new_vs_returning: null,
    identified_viewer_id: null,
  }));
}

export function mockVslFunnel(vslId: string, opts?: { prior?: boolean }) {
  // Deterministic per vslId, same as before — `prior: true` salts the seed
  // string so the prior-period fixture is a distinct-but-still-deterministic
  // snapshot (not a live query), letting the VSL funnel's prior-period
  // comparison have real-looking mock data under Dev Bypass rather than
  // comparing a snapshot against an identical copy of itself.
  const seed = opts?.prior ? `${vslId}:prior` : vslId;
  const variant = [...seed].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 140;
  return {
    pageLoads: 1900 + variant * 2,
    totalPlays: 1160 + variant,
    pct25Reached: 860 + variant,
    pct50Reached: 645 + Math.round(variant * 0.8),
    pct75Reached: 460 + Math.round(variant * 0.6),
    pct90Reached: 350 + Math.round(variant * 0.4),
    pct100Reached: 245 + Math.round(variant * 0.3),
    ctaClicks: 108 + Math.round(variant * 0.2),
    applicationCount: 22 + (variant % 12),
    showCount: 14 + (variant % 8),
    closeCount: 4 + (variant % 4),
    cashCents: 320000 + variant * 900,
    wistiaConfigured: true,
    metricIngestionSource: "csv" as const,
  };
}

export function mockVslActionQueue() {
  return [
    {
      vsl_id: "mock-vsl-2",
      vsl_name: "Webinar Replay",
      action: "review_retention",
      reason: "Completion rate is below the 25% review threshold.",
      status: "queued" as const,
      recommendation_id: null,
    },
    {
      vsl_id: "mock-testimonial-2",
      vsl_name: "Casey — First qualified calls in 30 days",
      action: "review_conversion",
      reason: "Viewer-to-lifecycle joins are unavailable without verified IDs.",
      status: "running" as const,
      recommendation_id: "mock-rec-1",
    },
  ];
}

export function mockSearchLeads() {
  return mockLeads()
    .slice(0, 8)
    .map((l) => ({ id: l.id, full_name: l.full_name, email: l.email }));
}

export function mockWeeklyReport(): WeeklyReport {
  const now = new Date();
  const weekEnd = now.toISOString().slice(0, 10);
  const weekStart = new Date(now.getTime() - 7 * 86400e3).toISOString().slice(0, 10);
  return {
    weekStart,
    weekEnd,
    cash: { curr: 4_250_000, prev: 3_650_000, deltaPct: 16.4 },
    calls: { booked: 24, showed: 18, closes: 8, showRate: 75, closeRate: 44.4 },
    newLeads: 46,
    repPerformance: {
      closers: [
        { name: "Jordan Blake", sets: 0, closes: 4, cashCents: 2_100_000 },
        { name: "Sam Rivera", sets: 0, closes: 3, cashCents: 1_450_000 },
        { name: "Casey Nguyen", sets: 0, closes: 1, cashCents: 520_000 },
      ],
      setters: [
        { name: "Taylor Brooks", sets: 14, closes: 5, cashCents: 1_850_000 },
        { name: "Morgan Lee", sets: 11, closes: 3, cashCents: 980_000 },
      ],
    },
    funnelHealth: {
      cap: {
        status: "ok",
        sentence:
          "Closes are limited by show rate: 18 of 24 booked calls showed; the 6 no-shows are worth up to ≈2.7 closes, if they'd converted at your current 44.4% close rate.",
      },
      working: {
        status: "ok",
        sentence: "Show rate is your strongest mover this period: 65.2% → 75.0% (18 of 24 showed).",
      },
    },
    contentMix: {
      mix: { educational: 35, credibility: 30, authoritative: 15, relatability: 20 },
      insufficientData: false,
      totalWeight: 42,
      minTotalWeight: 15,
      weights: { educational: 15, credibility: 13, authoritative: 6, relatability: 8 },
      drivers: [],
      evidence: { faq: [], setter_calls: [], intakes: [], reels: [] },
      counts: { faq: 3, setter_calls: 5, intakes: 2, reels: 6 },
    },
    weeklyContentCheck: {
      per: {},
      reels: 6,
      missing: [],
      untracked: 0,
      best: "educational",
      worst: null,
      worstDiagnosis: null,
      total: 6,
    },
    clientHealth: {
      atRiskCount: 2,
      renewalStageBreakdown: {
        not_started: 9,
        conversation_started: 3,
        offer_sent: 1,
        renewed: 2,
        lost: 0,
      },
    },
    hiringPipeline: {
      stageBreakdown: {
        applied: 12,
        needs_grading: 4,
        interview_worthy: 3,
        trial_call: 1,
        offer_sent: 1,
        hired: 1,
        rejected: 6,
      },
      newApplicantsThisWeek: 5,
    },
    trends: ["Cash up 16% WoW", "1 content mechanism not posted this week"],
  };
}

/** Real-shaped lead_response_events rows for the Inbound Dialer's Speed-to-
 * Lead section and its attribution-source branching (Priority 5) — three
 * distinct platforms so the merge visual has more than one source to show. */
export function mockLeadResponseEvents() {
  const now = Date.now();
  const platforms = ["instagram", "instagram", "tiktok", "youtube"];
  // Rotating rep/campaign values (including some null, matching real-world
  // partial tagging) so the Speed-to-Lead rep/campaign filters have real
  // variety to filter against under Dev Bypass rather than an all-null
  // column that could never exercise the filtering logic.
  const reps = ["mock-rep-1", "mock-rep-2", null];
  const campaigns = ["Fall Launch", "Evergreen Retarget", null];
  return platforms.flatMap((platform, pi) =>
    Array.from({ length: 6 - pi }).map((_, i) => {
      const idx = pi * 10 + i;
      const createdAt = new Date(now - idx * 4 * 3600e3).toISOString();
      return {
        lead_id: `mock-lre-${idx}`,
        lead_created_at: createdAt,
        lead_assigned_at: createdAt,
        first_attempt_at: new Date(now - idx * 4 * 3600e3 + 3 * 60e3).toISOString(),
        first_connection_at: null,
        rep_id: reps[idx % reps.length],
        source_platform: platform,
        lead_source: platform,
        campaign: campaigns[idx % campaigns.length],
        connected: idx % 2 === 0,
        qualified: idx % 3 === 0,
        set: idx % 4 === 0,
        booked_call: idx % 4 === 0,
        showed: idx % 5 === 0,
        closed: false,
        content_id: null,
        call_id: null,
        client_id: null,
        payment_id: null,
        event_at: createdAt,
        event_type: "dial_attempt",
      };
    }),
  );
}

/* ------------------------------------------------------------------ *
 * Mentee Results (/fulfillment) and Event Bus (/events) fixtures.
 *
 * These two were the last authenticated pages with no Dev Bypass data —
 * both queried Supabase directly, so a demo walkthrough hit "0 active
 * mentees" and "0 events in range" while the other 24 pages showed a
 * populated product. Everything below is shaped to the exact select lists
 * those two routes issue.
 * ------------------------------------------------------------------ */

/** Per-mentee check-ins for Mentee Results. Richer than mockDailyWinsRows(),
 * which has no win_description/blocker — this page renders both. */
export function mockFulfillmentCheckpoints(clientId: string) {
  const now = Date.now();
  const seeds = [
    {
      win: "Closed the Henderson renewal a week early.",
      types: ["financial"],
      amount: 250_000,
      energy: 9,
      blocker: null,
    },
    {
      win: "Ran the full outreach block without checking the phone once.",
      types: ["habit"],
      amount: 0,
      energy: 8,
      blocker: null,
    },
    {
      win: "Rewrote the offer section of the pitch after listening back to three calls.",
      types: ["mindset"],
      amount: 0,
      energy: 7,
      blocker: "Still talking past the objection instead of sitting in it.",
    },
    {
      win: "Two deposits collected off the Tuesday webinar list.",
      types: ["financial", "habit"],
      amount: 90_000,
      energy: 8,
      blocker: null,
    },
    {
      win: "First week hitting the dial target every single day.",
      types: ["habit"],
      amount: 0,
      energy: 6,
      blocker: "Energy dipped hard on day four.",
    },
  ];
  // Deterministic per client so switching between mentees shows different
  // histories rather than the same five rows.
  const offset = clientId.charCodeAt(clientId.length - 1) % 3;
  return seeds.map((s, i) => ({
    win_date: new Date(now - (i + offset) * 86400e3).toISOString().slice(0, 10),
    win_description: s.win,
    win_types: s.types,
    financial_amount_cents: s.amount,
    energy_score: s.energy,
    blocker: s.blocker,
  }));
}

/** One onboarding intake response. Keys are the exact ones /fulfillment's
 * SignalCards read (current_pain, desired_identity, tried_before, fear,
 * pivotal_moment, beliefs_shifted) — any other key renders as "No intake
 * answer", which is what a guessed key set produced. */
export function mockFulfillmentIntake() {
  return {
    submitted_at: new Date(Date.now() - 38 * 86400e3).toISOString(),
    responses: {
      current_pain:
        "Revenue swings between $12K and $30K a month and I can never tell which one next month is going to be.",
      desired_identity:
        "The operator who knows his numbers cold — not the guy guessing from a gut feel and a Stripe dashboard.",
      tried_before:
        "Two agencies and a cold email tool. Both sold me leads; neither fixed the fact that half my booked calls never show.",
      fear: "Hiring a second closer and finding out the bottleneck was me all along.",
      pivotal_moment:
        "Lost a $15K deal because nobody followed up for nine days. Nothing was broken — it just wasn't anyone's job.",
      beliefs_shifted:
        "Stopped believing this was a traffic problem once I saw show rate was the number actually moving.",
    },
  };
}

/** Live event stream rows for /events. */
/** Only event types the app really emits — see src/lib/event-catalog.ts.
 *  `call.booked` and `alert.fired` used to sit here and nothing emits either,
 *  so the demo taught event types a subscription could never receive. */
export function mockEventBusEvents() {
  const now = Date.now();
  const seeds: Array<[string, string, Record<string, unknown>]> = [
    ["payment.collected", "payment", { amount_cents: 250_000, currency: "USD", source: "stripe" }],
    ["call.closed_won", "call", { closer: "Alex Rivera", contract_value_cents: 500_000 }],
    ["lead.created", "lead", { source: "meta_ads", campaign: "Evergreen — Broad" }],
    [
      "lead.application_submitted",
      "lead",
      { form: "Career AI Accelerator", utm_source: "instagram" },
    ],
    ["onboarding.submitted", "onboarding_response", { client: "Jordan Ellis" }],
    ["payment.failed", "payment", { amount_cents: 125_000, reason: "insufficient_funds" }],
    ["digest.weekly", "digest", { week_of: "2026-09-21" }],
    ["connector.verified", "connector_connection", { connector: "calendly" }],
  ];
  return seeds.map((s, i) => ({
    id: `mock-event-${i + 1}`,
    event_type: s[0],
    subject_type: s[1],
    payload: s[2],
    occurred_at: new Date(now - i * 37 * 60_000).toISOString(),
    actor_user_id: null,
  }));
}

/** Webhook subscriptions (config, not a log — no date scoping). */
export function mockWebhookSubscriptions() {
  return [
    {
      id: "mock-sub-1",
      org_id: DEV_BYPASS_ORG_ID,
      name: "Discord event alerts",
      // A full-looking URL, because the panel masks it for display and the
      // fixture should exercise that rather than pre-masking it here.
      target_url:
        "https://discord.com/api/webhooks/1402993771000000/mockTokenThatIsNotRealAtAll0042",
      channel: "discord",
      // Only types the app actually dispatches: `call.booked` used to sit here
      // and nothing emits it, so the fixture demonstrated a subscription that
      // can never fire as though it were a normal one.
      event_types: ["lead.created", "lead.qualified", "call.closed_won", "payment.collected"],
      active: true,
      created_at: new Date(Date.now() - 52 * 86400e3).toISOString(),
    },
    {
      id: "mock-sub-2",
      org_id: DEV_BYPASS_ORG_ID,
      name: "Zapier fan-out",
      target_url: "https://hooks.zapier.com/hooks/catch/18274610/mockcatchhook",
      channel: "zapier",
      event_types: ["payment.collected", "digest.weekly"],
      active: true,
      created_at: new Date(Date.now() - 20 * 86400e3).toISOString(),
    },
  ];
}

/** Delivery attempts. Includes one real failure — a demo that only ever
 * shows green teaches the wrong thing about what this page is for. */
export function mockWebhookDeliveries() {
  const now = Date.now();
  return Array.from({ length: 12 }, (_, i) => {
    const failed = i === 3;
    return {
      id: `mock-delivery-${i + 1}`,
      status: failed ? "failed" : "delivered",
      response_code: failed ? 500 : 200,
      attempt: failed ? 3 : 1,
      created_at: new Date(now - i * 41 * 60_000).toISOString(),
      subscription_id: i % 2 === 0 ? "mock-sub-1" : "mock-sub-2",
    };
  });
}

/** Per-connector sync state. */
export function mockConnectorSyncStatus() {
  const now = Date.now();
  return [
    {
      id: "mock-sync-1",
      org_id: DEV_BYPASS_ORG_ID,
      connection_id: "mock-conn-stripe",
      resource: "default",
      state: "connected",
      last_sync_at: new Date(now - 6 * 60_000).toISOString(),
      next_sync_at: new Date(now + 54 * 60_000).toISOString(),
      cursor: null,
      last_error: null,
      records_synced: 418,
      updated_at: new Date(now - 6 * 60_000).toISOString(),
    },
    {
      id: "mock-sync-2",
      org_id: DEV_BYPASS_ORG_ID,
      connection_id: "mock-conn-typeform",
      resource: "default",
      state: "connected",
      last_sync_at: new Date(now - 2 * 3600_000).toISOString(),
      next_sync_at: new Date(now + 60 * 60_000).toISOString(),
      cursor: null,
      last_error: null,
      records_synced: 96,
      updated_at: new Date(now - 2 * 3600_000).toISOString(),
    },
  ];
}

/** Raw inbound payloads, including one that failed to process. */
export function mockRawPayloads() {
  const now = Date.now();
  const seeds: Array<[string, string, string | null]> = [
    ["charge.succeeded", "stripe", null],
    ["form_response", "typeform", null],
    ["charge.succeeded", "stripe", null],
    ["payment.succeeded", "whop", "No matching client for payer email"],
    ["form_response", "typeform", null],
  ];
  return seeds.map((s, i) => ({
    id: `mock-raw-${i + 1}`,
    resource: s[0],
    connector_id: s[1],
    received_at: new Date(now - i * 53 * 60_000).toISOString(),
    processed_at: s[2] ? null : new Date(now - i * 53 * 60_000 + 900).toISOString(),
    process_error: s[2],
  }));
}

/* ------------------------------------------------------------------ *
 * Mentee Onboarding intakes.
 *
 * Shaped exactly like the route's own select: responses keyed by the
 * QUESTIONS keys, plus the clients join. `mechanism_signals` is NOT typed
 * out by hand — it is computed here with the same scoreText/addWeights
 * the real submit path uses, so the Mechanism Signal Tags band shows the
 * tags these answers would genuinely have produced rather than a set of
 * numbers chosen to look good.
 * ------------------------------------------------------------------ */
const MOCK_INTAKE_ANSWERS: {
  client: string;
  offer: string;
  daysAgo: number;
  submitted: boolean;
  a: Record<string, string>;
}[] = [
  {
    client: "Jordan Ellis",
    offer: "Operator System",
    daysAgo: 38,
    submitted: true,
    a: {
      name: "Jordan Ellis",
      first_touchpoint:
        "A breakdown video explaining how you structure a $10k offer — I watched it twice.",
      pivotal_moment:
        "The case study where the client went from 2 to 9 calls a week. The numbers were specific, not hype.",
      objections_before:
        "I'd been burned by a mastermind that was just a Slack group. I didn't believe this was different.",
      join_sooner:
        "Show the actual weekly cadence earlier. I didn't know what I'd be doing day to day until the call.",
      why_us: "You were the only one who showed the system instead of the lifestyle.",
      current_pain: "I'm closing but my pipeline is feast or famine — no predictable lead flow.",
      desired_identity: "An operator who runs a team, not a freelancer who sells their own calls.",
      tried_before:
        "Cold email agency, a VA for DMs, and two courses. All tactics, no operating system.",
      fear: "That I'll build the machine and still be the bottleneck inside it.",
      beliefs_shifted: "That $30k months come from throughput, not from charging more per client.",
      content_type_helped:
        "The teardown format — watching you audit someone else's funnel line by line.",
      experience_level: "Intermediate",
      current_revenue: "$18,000/mo",
      target_revenue_90d: "$45,000/mo",
      north_star_outcome: "A sales team of two closers running without me on every call.",
      success_metric: "Calls booked per week, and close rate holding above 35%.",
      current_offer: "Done-with-you operator coaching, $5k, 12 weeks.",
      audience_size: "9,400 on IG, 1,200 email",
      current_funnel: "IG content -> DM -> call. No VSL, no paid.",
      biggest_bottleneck: "Lead flow. Everything downstream converts fine.",
      team_setup: "Me and one part-time setter.",
      tech_stack: "Close, Calendly, Stripe, Notion",
      weekly_hours: "25",
      learning_style: "Watch then do",
      accountability_pref: "Weekly call",
    },
  },
  {
    client: "Casey Nguyen",
    offer: "Operator System",
    daysAgo: 21,
    submitted: true,
    a: {
      name: "Casey Nguyen",
      first_touchpoint:
        "A client result post — the screenshot of their Stripe dashboard with the caption about churn.",
      pivotal_moment: "When you replied to my comment with an actual diagnosis instead of 'DM me'.",
      objections_before:
        "The price. I had the money but I couldn't justify it against another hire.",
      join_sooner:
        "A shorter proof path. One 15-minute call where you tell me what's broken would have closed me a month earlier.",
      why_us: "Proof. Everyone else had testimonials; you had numbers with dates on them.",
      current_pain: "My offer converts on calls but nobody books. The top of the funnel is dead.",
      desired_identity: "Someone whose calendar fills without them posting every day.",
      tried_before:
        "Paid ads with no offer clarity. Burned $6k learning that traffic can't fix positioning.",
      fear: "That the problem is me on camera, and no system fixes that.",
      beliefs_shifted:
        "That consistency beats quality — I was polishing one post a week instead of shipping five.",
      content_type_helped:
        "Behind the scenes of your own calls. Seeing the objection handled live.",
      experience_level: "Advanced",
      current_revenue: "$32,000/mo",
      target_revenue_90d: "$60,000/mo",
      north_star_outcome: "Predictable 40 calls a month without paid spend.",
      success_metric: "Applications per week.",
      current_offer: "High-ticket consulting, $12k, 6 months.",
      audience_size: "22,000 on IG, 4,100 email",
      current_funnel: "Content -> application -> call. No nurture sequence.",
      biggest_bottleneck: "Application volume.",
      team_setup: "Me, an editor, and a VA.",
      tech_stack: "HubSpot, Calendly, Stripe",
      weekly_hours: "35",
      learning_style: "Read then ask",
      accountability_pref: "Async check-ins",
    },
  },
  {
    client: "Priya Advani",
    offer: "Operator System",
    daysAgo: 9,
    submitted: true,
    a: {
      name: "Priya Advani",
      first_touchpoint: "A friend sent me your thread about why discovery calls don't close.",
      pivotal_moment:
        "Reading the thread twice and realising I was doing every single thing in the 'don't' list.",
      objections_before: "Timing. I was mid-launch and thought I couldn't take on anything else.",
      join_sooner:
        "Nothing you could have done — I needed the launch to fail first to believe the diagnosis.",
      why_us: "You were specific about who it is not for, which made me trust that it was for me.",
      current_pain:
        "I don't know which of my content actually produces revenue, so I can't double down.",
      desired_identity: "An owner who makes decisions from a dashboard instead of a feeling.",
      tried_before: "A tracking spreadsheet I abandoned after three weeks.",
      fear: "That the data will show most of what I do doesn't matter.",
      beliefs_shifted:
        "That attribution is possible at my size. I assumed it was an enterprise problem.",
      content_type_helped: "Long-form teaching. The threads, not the reels.",
      experience_level: "Intermediate",
      current_revenue: "$11,000/mo",
      target_revenue_90d: "$25,000/mo",
      north_star_outcome: "Know the cash value of every content pillar.",
      success_metric: "Revenue attributed per piece.",
      current_offer: "Group program, $3k, 8 weeks.",
      audience_size: "6,800 on IG, 900 email",
      current_funnel: "Threads -> email list -> group launch twice a year.",
      biggest_bottleneck: "No evergreen offer between launches.",
      team_setup: "Solo.",
      tech_stack: "ConvertKit, Stripe, Airtable",
      weekly_hours: "20",
      learning_style: "Watch then do",
      accountability_pref: "Weekly call",
    },
  },
  {
    client: "Marcus Webb",
    offer: "Starter Track",
    daysAgo: 2,
    submitted: false,
    a: {
      name: "Marcus Webb",
      first_touchpoint: "Your podcast episode on why most setters quit in week three.",
      pivotal_moment: "",
      objections_before: "Whether I'm too early — I've only had four clients total.",
      join_sooner: "",
      why_us: "",
      current_pain: "I have no repeatable way to get the next client.",
      desired_identity: "",
      tried_before: "",
      fear: "",
      beliefs_shifted: "",
      content_type_helped: "",
      experience_level: "Beginner",
      current_revenue: "$3,500/mo",
      target_revenue_90d: "$12,000/mo",
      north_star_outcome: "",
      success_metric: "",
      current_offer: "1:1 coaching, $1.5k",
      audience_size: "1,100 on IG",
      current_funnel: "",
      biggest_bottleneck: "",
      team_setup: "Solo.",
      tech_stack: "",
      weekly_hours: "",
      learning_style: "",
      accountability_pref: "",
    },
  },
];

/** Intake rows in the exact shape `_authenticated.onboarding.tsx` selects. */
export function mockOnboardingResponses() {
  const now = Date.now();
  return MOCK_INTAKE_ANSWERS.map((row, i) => {
    const created = new Date(now - row.daysAgo * 86400e3).toISOString();
    let weights = emptyWeights();
    for (const key of ["first_touchpoint", "pivotal_moment", "join_sooner"] as const) {
      weights = addWeights(weights, scoreText(row.a[key], 1));
    }
    return {
      id: `mock-intake-${i + 1}`,
      responses: row.a,
      mechanism_signals: weights,
      // An unsubmitted row is a real state the page counts separately
      // ("Pending"), so one fixture is deliberately left open.
      submitted_at: row.submitted ? created : null,
      created_at: created,
      share_token: `mock-token-${i + 1}`,
      clients: { full_name: row.client, offer_name: row.offer },
    };
  });
}

/* ------------------------------------------------------------------ */
/* CRM board                                                           */
/* ------------------------------------------------------------------ */

/** The stages each pipeline is seeded with, mirroring the CRM board
 *  migrations. Kept here so dev-bypass draws the same columns a real
 *  workspace has, rather than an invented shape that hides layout problems. */
const MOCK_CRM_STAGES: Record<string, [string, boolean, boolean, BoardSegment][]> = {
  Applications: [
    ["Partial Submit", false, false, "in_play"],
    ["Unqualified Application", false, true, "closed_out"],
    ["Qualified Application", false, false, "in_play"],
    ["Follow-Up", false, false, "in_play"],
    ["Ghosted", false, false, "closed_out"],
    ["DQ", false, true, "closed_out"],
  ],
  Sales: [
    ["Booked", false, false, "in_play"],
    ["Confirmed", false, false, "in_play"],
    ["No Show", false, false, "in_play"],
    ["Follow Up (short term)", false, false, "in_play"],
    ["Follow Up (long term)", false, false, "in_play"],
    ["Deposit", true, false, "partial"],
    ["Closed", true, false, "closed_out"],
    ["No Close", false, true, "closed_out"],
    ["Bad Fit", false, true, "closed_out"],
    ["DQ", false, true, "closed_out"],
    ["IGNORE", false, true, "closed_out"],
  ],
  "Cancelled calls": [
    ["Cancelled by Lead", false, true, "closed_out"],
    ["Disqualified", false, true, "closed_out"],
    ["Didn't Answer", false, false, "in_play"],
    ["Requested", false, false, "in_play"],
    ["Follow-Up", false, false, "in_play"],
    ["Cancelled on Calendly", false, true, "closed_out"],
  ],
};

const MOCK_CRM_TIERS = ["high", "low", null];
const MOCK_CRM_PLATFORMS = ["instagram", "youtube", "tiktok", "linkedin", null];

/**
 * A populated board for dev-bypass.
 *
 * Every stage gets at least one card so the columns, the segment tabs and
 * the Call forms menu can all be seen without a real workspace. Leads are
 * spread deterministically rather than randomly, so a screenshot taken
 * twice looks the same.
 */
export function mockCrmBoard(pipeline: string) {
  const defs = MOCK_CRM_STAGES[pipeline] ?? MOCK_CRM_STAGES.Sales;
  const now = Date.now();
  const stages = defs.map(([name, won, lost, segment], i) => ({
    id: `mock-stage-${pipeline}-${i}`.replace(/\s+/g, "-").toLowerCase(),
    name,
    position: i + 1,
    is_closed_won: won,
    is_closed_lost: lost,
    board_segment: segment,
    system_key:
      pipeline === "Sales" && name === "Booked"
        ? "booked"
        : pipeline === "Applications" && name === "Partial Submit"
          ? "partial_submit"
          : null,
  }));

  const leads = stages.flatMap((stage, si) =>
    // 1-3 cards per column, so the board looks uneven the way a real one does.
    Array.from({ length: (si % 3) + 1 }, (_, j) => {
      const n = si * 3 + j;
      const name = MOCK_LEAD_NAMES[n % MOCK_LEAD_NAMES.length];
      // Only live stages carry an upcoming call — a closed-out lead with a
      // meeting on the calendar would be a contradiction on the card.
      const live = stage.board_segment === "in_play";
      const hasCall = live && j === 0;
      return {
        id: `mock-crm-lead-${stage.id}-${j}`,
        full_name: name,
        email: `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`,
        phone: n % 3 === 0 ? `(555) ${100 + n}-${1000 + n * 7}` : null,
        crm_stage_id: stage.id,
        ticket_tier: MOCK_CRM_TIERS[n % MOCK_CRM_TIERS.length],
        source_platform: MOCK_CRM_PLATFORMS[n % MOCK_CRM_PLATFORMS.length],
        assigned_setter_id: null,
        created_at: new Date(now - n * 9 * 3600e3).toISOString(),
        calls: hasCall
          ? [
              {
                id: `mock-call-${stage.id}-${j}`,
                scheduled_for: new Date(now + (n + 1) * 7 * 3600e3).toISOString(),
                status: "booked",
                cancelled: false,
                calendly_cancel_url: "https://calendly.com/cancellations/mock",
                calendly_reschedule_url: "https://calendly.com/reschedulings/mock",
              },
            ]
          : [],
      };
    }),
  );

  return { stages, leads, bookingUrl: "https://calendly.com/ascend-capital/intro-call" };
}

/** A Typeform definition shaped like a real application form, with semantic
 *  refs matching the narrowed keys mock leads carry. Dev preview only. */
export function mockTypeformDefinition() {
  const q: [string, string, string][] = [
    ["first_name", "First name", "short_text"],
    ["email", "Email", "email"],
    ["experience", "How much trading experience do you have?", "multiple_choice"],
    ["work_school", "Are you working or in school right now?", "multiple_choice"],
    ["focus", "What do you want to focus on?", "multiple_choice"],
    ["goal", "What's your income goal for the next 12 months?", "multiple_choice"],
    ["income", "What's your current monthly income?", "multiple_choice"],
    ["capital", "How much capital can you invest in yourself?", "multiple_choice"],
    ["credit", "What's your credit score range?", "multiple_choice"],
    ["time", "How many hours a week can you commit?", "multiple_choice"],
    ["commitment", "On a scale of 1–10, how committed are you?", "opinion_scale"],
    ["intro", "Thanks — we'll be in touch.", "statement"],
  ];
  return { fields: q.map(([ref, title, type], i) => ({ id: `f${i}`, ref, title, type })) };
}

/** Closer / setter roster (team_members) for Dev Bypass. */
export function mockRepRoster() {
  return [
    { id: "00000000-0000-4000-8000-00000000c101", name: "Sam Ortiz", role: "closer" },
    { id: "00000000-0000-4000-8000-00000000c102", name: "Riley Chen", role: "closer" },
    { id: "00000000-0000-4000-8000-00000000d201", name: "Jordan Pike", role: "dm_setter" },
    { id: "00000000-0000-4000-8000-00000000d202", name: "Alex Moreau", role: "inbound_dialer" },
  ];
}

/**
 * Dev-bypass rows for the Main Hub's Best periods board: ~14 months of
 * payments, leads, calls and EOD reports with a seasonal swing, so months,
 * weeks and days all have something to rank. Deterministic (seeded), never
 * shown outside dev bypass.
 */
export function mockPeriodRows(): import("./period-leaderboard").PeriodRows {
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const rows: import("./period-leaderboard").PeriodRows = {
    payments: [],
    leads: [],
    calls: [],
    setter: [],
  };
  const today = new Date();
  for (let back = 420; back >= 0; back--) {
    const day = new Date(today.getTime() - back * 86400e3);
    const iso = day.toISOString().slice(0, 10);
    // Busier in Jan–Mar and Sep–Oct, quieter in summer and December.
    const month = day.getUTCMonth();
    const season = [1.4, 1.25, 1.15, 0.95, 0.85, 0.7, 0.65, 0.75, 1.1, 1.2, 0.95, 0.6][month];
    const weekday = day.getUTCDay() === 0 || day.getUTCDay() === 6 ? 0.45 : 1;
    const level = season * weekday * (0.6 + rand() * 0.8);
    const leads = Math.round(level * 9);
    for (let i = 0; i < leads; i++)
      rows.leads.push({ created_at: `${iso}T${10 + (i % 10)}:00:00Z` });
    const calls = Math.round(level * 4);
    for (let i = 0; i < calls; i++) {
      const showed = rand() < 0.7;
      const closed = showed && rand() < 0.3;
      rows.calls.push({
        created_at: `${iso}T${12 + (i % 8)}:00:00Z`,
        showed,
        closed,
        cash_collected_cents: closed ? Math.round(150_000 + rand() * 350_000) : 0,
        contract_value_cents: closed ? Math.round(500_000 + rand() * 700_000) : 0,
        original_currency: "USD",
      });
    }
    const pays = Math.round(level * 2.2);
    for (let i = 0; i < pays; i++)
      rows.payments.push({
        amount_cents: Math.round(100_000 + rand() * 400_000),
        collected_at: `${iso}T${14 + (i % 6)}:00:00Z`,
      });
    rows.setter.push({
      activity_date: iso,
      cash_collected_cents: 0,
      calls_on_calendar: null,
      sets: Math.round(level * 5),
      live_calls: 0,
      closes: 0,
      dials: Math.round(level * 140),
      original_currency: "USD",
    });
  }
  return rows;
}

/** Dev-bypass "Your numbers" on Home, built through the real buildMyNumbers. */
export function mockMyNumbers(
  kind: import("./my-numbers").RepKind,
  from: string,
  to: string,
): import("./my-numbers").MyNumbers {
  let seed = kind.length * 31;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const days = datesBetween(from, to);
  let closesSoFar = 0;
  const calls = days.flatMap((d) =>
    Array.from({ length: 2 + Math.floor(rand() * 3) }, (_, i) => {
      const showed = rand() < 0.72;
      const closed = showed && rand() < 0.32;
      return {
        scheduled_for: `${d}T${14 + i}:00:00Z`,
        created_at: `${d}T${14 + i}:00:00Z`,
        showed,
        closed,
        cash_collected_cents: closed ? Math.round(200_000 + rand() * 300_000) : 0,
        contract_value_cents: closed ? Math.round(600_000 + rand() * 600_000) : 0,
        // Every other close the closer set themselves.
        self_booked: closed && closesSoFar++ % 2 === 0,
      };
    }),
  );
  const eod = days.map((d) => ({
    activity_date: d,
    cash_collected_cents: rand() < 0.35 ? Math.round(150_000 + rand() * 250_000) : 0,
    total_revenue_cents: rand() < 0.35 ? Math.round(500_000 + rand() * 500_000) : 0,
    calls_on_calendar: null,
    sets: Math.round(3 + rand() * 5),
    live_calls: Math.round(2 + rand() * 3),
    closes: rand() < 0.3 ? 1 : 0,
    dials: Math.round(90 + rand() * 80),
  }));
  return buildMyNumbers({
    kind,
    name: kind === "closer" ? "Dev Closer" : kind === "dialer" ? "Dev Dialer" : "Dev Setter",
    from,
    to,
    timeZone: "UTC",
    calls,
    eod,
    applications: kind === "closer" ? null : Math.round(days.length * 1.4),
    verified: null,
    rates: { closerPct: 10, setterPct: 5, dialerPct: 5 },
    fxRates: {},
  });
}

/** Dev-bypass Live activity panel: the last few hours of a busy workspace,
 *  in the shapes the event bus and leads table really hold. */
export function mockLiveActivity() {
  const now = Date.now();
  const ago = (min: number) => new Date(now - min * 60_000).toISOString();
  const inDays = (d: number, hourUtc: number) => {
    const t = new Date(now + d * 86_400_000);
    t.setUTCHours(hourUtc, 0, 0, 0);
    return t.toISOString();
  };
  const ev = (
    id: string,
    event_type: string,
    min: number,
    payload: object,
    subject_id?: string,
  ) => ({
    id,
    event_type,
    occurred_at: ago(min),
    subject_id: subject_id ?? null,
    // Every mock item is about a (fake) lead and, for money, a client, so
    // the panel's actions show in the preview.
    payload: {
      lead_id: `00000000-0000-4000-8000-${id.replace(/\D/g, "").padStart(12, "0")}`,
      ...(event_type.startsWith("payment.")
        ? { client_id: `00000000-0000-4000-9000-${id.replace(/\D/g, "").padStart(12, "0")}` }
        : {}),
      ...payload,
    },
  });
  const events = [
    ev("e1", "payment.collected", 2, {
      amount_usd_cents: 250_000,
      currency: "USD",
      client_name: "Jordan Ellis",
      product: "Career AI Accelerator",
      processor: "stripe",
    }),
    ev("e2", "lead.application_submitted", 9, { application_data: {} }, "ml-1"),
    ev("e3", "call.booked", 14, {
      lead: { full_name: "Ana Ruiz" },
      scheduled_for: inDays(2, 20),
      closer_name: "Sam Ortiz",
    }),
    ev("e4", "payment.failed", 41, {
      amount_usd_cents: 125_000,
      currency: "USD",
      client_name: "Marcus Lee",
      failure_reason: "insufficient_funds",
      processor: "stripe",
    }),
    ev("e5", "call.cancelled", 66, {
      lead: { full_name: "Dev Patel" },
      scheduled_for: inDays(1, 17),
      cancellation_reason: "Need to talk it over with my partner",
    }),
    ev("e6", "call.closed_won", 95, {
      lead: { full_name: "Chloe Martin" },
      closer_name: "Riley Chen",
      contract_value_cents: 600_000,
    }),
    ev("e7", "call.rescheduled", 140, {
      lead: { full_name: "Omar Haddad" },
      scheduled_for: inDays(3, 15),
    }),
    ev("e8", "lead.applied_not_booked", 200, {
      lead: { full_name: "Grace Kim", source_platform: "youtube" },
    }),
    ev("e9", "payment.refunded", 60 * 26, {
      amount_usd_cents: 50_000,
      currency: "USD",
      client_name: "Ben Ross",
      reason: "requested_by_customer",
    }),
    ev("e10", "onboarding.submitted", 60 * 27, { client_name: "Jordan Ellis" }),
  ];
  const leads = [
    {
      id: "ml-1",
      full_name: "Priya Shah",
      created_at: ago(9),
      source_platform: "instagram",
      source_campaign: null,
    },
    {
      id: "ml-2",
      full_name: "Leo Park",
      created_at: ago(23),
      source_platform: "tiktok",
      source_campaign: "Reel 14",
    },
    {
      id: "ml-3",
      full_name: "Sara Nunez",
      created_at: ago(78),
      source_platform: "linkedin",
      source_campaign: null,
    },
    {
      id: "ml-4",
      full_name: "Tom Becker",
      created_at: ago(60 * 25),
      source_platform: "youtube",
      source_campaign: "VSL",
    },
  ];
  return { events, leads };
}
