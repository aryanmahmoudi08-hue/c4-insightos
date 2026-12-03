import { type RepMetricOption } from "@/components/rep-leaderboard";
import { buildDemoCoreDataset } from "@/lib/demo-fixtures";

export type ActivityRole = "dm_setter" | "inbound_dialer";

export interface Props {
  role: ActivityRole;
  title: string;
  subtitle: string;
}

export const NUM = (v: FormDataEntryValue | null) => Number(v ?? 0) || 0;

// Em-dash, not "0.0%", with no denominator — "0.0% pick-up rate" on the page
// header claims nobody answered rather than that nobody was dialed.
export const pct = (n: number, d: number) => (d > 0 ? `${((n / d) * 100).toFixed(1)}%` : "—");

/** Available-to-Dial state — real first-dial-attempt/ring, not assignment, is what removes a lead from the queue (spec: Active Leads Available to Dial). */
export type DialStatus = "Available" | "Dialed" | "Connected" | "Booked" | "Follow-up";

export function deriveDialStatus(
  lead: { status: string },
  event?: { firstAttemptAt: string | null; firstConnectionAt: string | null } | null,
): DialStatus {
  if (lead.status === "call_booked") return "Booked";
  if (lead.status === "follow_up") return "Follow-up";
  if (event?.firstConnectionAt) return "Connected";
  if (event?.firstAttemptAt) return "Dialed";
  return "Available";
}

export const LEAD_SOURCES = [
  "Instagram Spiderweb",
  "Keyword",
  "Inbound",
  "Referral",
  "Ads",
  "Other",
];

export interface ActivityLbPerson {
  name: string;
  cash: number;
  sets: number;
  qualified: number;
  closes: number;
  /** Null when the rate has no denominator — see the computation below. */
  showRate: number | null;
  closeRate: number | null;
  linksSent: number;
  contacted: number;
  connections: number;
  dials: number;
  pickupRate: number | null;
}

// Part C3 — exact per-role metric option lists for the setter/dialer leaderboard selector.
// Factories (not static arrays) so the leaderboard's Cash Collected column honors the
// global display-currency selection via the `money` formatter passed in from the component.
export const buildSetterMetrics = (
  money: (cents: number) => string,
): RepMetricOption<ActivityLbPerson>[] => [
  {
    key: "cash",
    label: "Cash Collected",
    spectrum: "hot",
    primary: (p) => money(p.cash),
    secondary: (p) => `${p.sets} sets`,
    rankBy: (p) => p.cash,
  },
  {
    key: "sets",
    label: "Sets",
    spectrum: "mid",
    primary: (p) => `${p.sets} sets`,
    secondary: (p) => `${p.qualified} qualified`,
    rankBy: (p) => p.sets,
  },
  {
    key: "qualified",
    label: "Qualified Convos",
    spectrum: "mid",
    primary: (p) => `${p.qualified}`,
    secondary: (p) => `${p.contacted} contacted`,
    rankBy: (p) => p.qualified,
  },
  {
    key: "closes",
    label: "Closes",
    spectrum: "hot",
    primary: (p) => `${p.closes}`,
    secondary: (p) => money(p.cash),
    rankBy: (p) => p.closes,
  },
  {
    key: "showRate",
    label: "Show Rate",
    spectrum: "mid",
    primary: (p) => (p.showRate === null ? "—" : `${p.showRate.toFixed(0)}%`),
    secondary: (p) => `${p.sets} sets`,
    rankBy: (p) => p.showRate ?? 0,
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
    key: "linksSent",
    label: "Links Sent",
    spectrum: "cold",
    primary: (p) => `${p.linksSent}`,
    secondary: (p) => `${p.contacted} contacted`,
    rankBy: (p) => p.linksSent,
  },
  {
    key: "contacted",
    label: "Leads Contacted",
    spectrum: "cold",
    primary: (p) => `${p.contacted}`,
    secondary: (p) => `${p.qualified} qualified`,
    rankBy: (p) => p.contacted,
  },
];

export const buildDialerMetrics = (
  money: (cents: number) => string,
): RepMetricOption<ActivityLbPerson>[] => [
  {
    key: "cash",
    label: "Cash Collected",
    spectrum: "hot",
    primary: (p) => money(p.cash),
    secondary: (p) => `${p.sets} sets`,
    rankBy: (p) => p.cash,
  },
  {
    key: "sets",
    label: "Sets",
    spectrum: "mid",
    primary: (p) => `${p.sets} sets`,
    secondary: (p) => `${p.connections} connects`,
    rankBy: (p) => p.sets,
  },
  {
    key: "connections",
    label: "Connects",
    spectrum: "cold",
    primary: (p) => `${p.connections}`,
    secondary: (p) => `${p.dials} dials`,
    rankBy: (p) => p.connections,
  },
  {
    key: "qualified",
    label: "Qualified Convos",
    spectrum: "mid",
    primary: (p) => `${p.qualified}`,
    secondary: (p) => `${p.connections} connects`,
    rankBy: (p) => p.qualified,
  },
  {
    key: "dials",
    label: "Dials",
    spectrum: "cold",
    primary: (p) => `${p.dials}`,
    secondary: (p) => `${p.connections} connects`,
    rankBy: (p) => p.dials,
  },
  {
    key: "pickupRate",
    label: "Pick-up Rate",
    spectrum: "cold",
    primary: (p) => (p.pickupRate === null ? "—" : `${p.pickupRate.toFixed(0)}%`),
    secondary: (p) => `${p.connections} connects`,
    rankBy: (p) => p.pickupRate ?? 0,
  },
  {
    key: "closes",
    label: "Closes",
    spectrum: "hot",
    primary: (p) => `${p.closes}`,
    secondary: (p) => money(p.cash),
    rankBy: (p) => p.closes,
  },
];

/**
 * Demo / Preview Data mode (Priority 5) — the `setter_activity` rows this
 * page's `allRows`/`prevAllRows` queries expect, sliced from the shared
 * `buildDemoCoreDataset()` fixture rather than a second demo dataset. Only
 * the columns the real `select("*")` would return that this page actually
 * reads are populated; anything genuinely connector-gated in real data
 * (links_clicked, post_booking_page_visits, pre_call_video_watches) stays
 * `null` here too, same honest "Requires connected X events" state real
 * data without that connector shows.
 */
export function demoSetterActivityRows(role: ActivityRole, from: string, to: string) {
  const demo = buildDemoCoreDataset();
  return demo.setterActivity
    .filter((a) => a.role === role && a.activity_date >= from && a.activity_date <= to)
    .map((a) => ({
      id: `demo-activity-${a.team_member_name}-${a.activity_date}`,
      org_id: "demo-org",
      user_id: null,
      downsells: 0,
      rate_today: null,
      objections: null,
      notes: null,
      lead_source: null,
      links_clicked: null,
      post_booking_page_visits: null,
      pre_call_video_watches: null,
      created_at: `${a.activity_date}T12:00:00.000Z`,
      updated_at: `${a.activity_date}T12:00:00.000Z`,
      original_currency: "USD",
      ...a,
    }));
}

// Callback attribution workflow (spec section 4) — real operational_work_items
// rows, not simulated. Requested/Due Today/Completed Today are computed from
// actual logged callbacks; empty until a dialer logs the first one.
export type CallbackRow = {
  id: string;
  entity_id: string | null;
  state: string;
  owner_id: string | null;
  due_at: string | null;
  next_action: string | null;
  created_at: string;
  updated_at: string;
  payload: { lead_name?: string } | null;
};
