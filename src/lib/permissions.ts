/**
 * Access-control catalogue.
 * Every sidebar surface is a "resource". For each we describe exactly what
 * "View" lets a rep see and what "Edit" lets them change, so access can be
 * granted deliberately instead of guessed at.
 */
import { Constants } from "@/integrations/supabase/types";
import type { Database } from "@/integrations/supabase/types";

export type ResourceDef = {
  key: string;
  label: string;
  group: string;
  /** What View grants. */
  view: string;
  /** What Edit grants on top of View. */
  edit: string;
  /** Flag surfaces that expose company-wide money or personnel data. */
  sensitive?: boolean;
};

export const RESOURCE_GROUPS = [
  "Main",
  "Sales",
  "Team",
  "Marketing",
  "Mentees",
  "Payments",
  "Reporting",
  "System",
] as const;

export const RESOURCES: ResourceDef[] = [
  {
    key: "home",
    label: "Home",
    group: "Main",
    view: "Personal, role-aware daily feed — today's numbers, focus items and alerts for your own role.",
    edit: "No separate edit actions of its own — a computed summary of data logged elsewhere.",
  },
  {
    key: "dashboard",
    label: "Main Hub",
    group: "Main",
    sensitive: true,
    view: "Company KPIs, cash collected, funnel, weekly digest and sparkline trends for the selected date range.",
    edit: "Rearrange tiles and save custom dashboard widgets / metric definitions.",
  },
  {
    key: "live_activity",
    label: "Live activity",
    group: "Main",
    sensitive: true,
    view: "The Live activity panel beside every page: each application, booking, cancellation, payment, failed payment, refund and new lead in the workspace as it happens, with names and amounts.",
    edit: "Nothing to edit — it lists what's recorded elsewhere.",
  },
  {
    key: "crm",
    label: "CRM",
    group: "Sales",
    view: "The pipeline board — Applications, Sales and Cancelled calls, with every lead card and its upcoming call.",
    edit: "Drag leads between stages, and open the Calendly book / cancel / reschedule links on a card.",
  },
  {
    key: "inbox",
    label: "Inbox",
    group: "Sales",
    view: "Conversations with leads (texts, calls, team notes and each lead's journey in one thread), and the pool of new leads waiting to be claimed. Reps see their own leads, new leads and leads they have a call with; managers see every conversation.",
    edit: "Claim new leads, text leads, and add team notes. Managers can also hand a lead to another rep.",
  },
  {
    key: "automations",
    label: "Automations",
    group: "Sales",
    view: "The automations (Call reminders) — whether each is on, its steps, and what it sent or skipped and why — plus the message templates reps insert in the Inbox.",
    edit: "Turn automations on or off, change their messages and timing, and write message templates.",
  },
  {
    key: "sms_blasts",
    label: "SMS Blasts",
    group: "Sales",
    view: "Every text blast sent through Sendblue — its message, who it went to, and delivered / failed / opted-out counts.",
    edit: "Create, start, pause and cancel blasts to filtered leads. Sending also needs an owner, admin, sales manager or growth ops role.",
  },
  {
    key: "leads",
    label: "Leads",
    group: "Sales",
    view: "The lead table with application answers, stage, priority, pre-call video status and full activity timeline.",
    edit: "Change lead status / stage / priority, toggle pre-call video watched, add notes, and run lead AI insights.",
  },
  {
    key: "links",
    label: "Link builder",
    group: "Sales",
    view: "Your tracked links to the company's pages, with real clicks and the leads each brought in. Managers also see every rep's links.",
    edit: "Make links tagged to yourself. Only owners and admins can change the list of company pages.",
  },
  {
    key: "eod_reports",
    label: "EOD Reports",
    group: "Sales",
    view: "The one-question-at-a-time EOD flow for DM Setter, Dialer and Closer.",
    edit: "Submit a daily EOD report for any of the three roles.",
  },
  {
    key: "dm_setter",
    label: "DM Setter dashboard",
    group: "Sales",
    view: "Setter activity: conversations, qualified convos, sets, show rate — plus the 5% payout tile.",
    edit: "Log and correct daily setter activity rows.",
  },
  {
    key: "inbound_dialer",
    label: "Inbound Dialer dashboard",
    group: "Sales",
    view: "Dial volume, connects, sets and the 5% payout tile.",
    edit: "Log and correct daily dialer activity rows.",
  },
  {
    key: "closer",
    label: "Closer dashboard",
    group: "Sales",
    view: "Calls, show rate, close rate, cash collected and the 10% payout tile.",
    edit: "Log call outcomes, cash collected, objections and key moments.",
  },
  {
    key: "team",
    label: "Team Members",
    group: "Team",
    sensitive: true,
    view: "Roster of setters, dialers and closers with their active status.",
    edit: "Add / deactivate members, change their role, and open per-person permission overrides.",
  },
  {
    key: "team_calendar",
    label: "Team Calendars",
    group: "Team",
    view: "Combined Google Calendar view of every connected rep's booked sales calls, plus confirmation status.",
    edit: "Connect/disconnect a rep's calendar and change a booking's confirmation status.",
  },
  {
    key: "hiring",
    label: "Hiring",
    group: "Team",
    sensitive: true,
    view: "Applicant pipeline with AI fit scores and interview stages.",
    edit: "Move applicants between stages, score them, and record notes.",
  },
  {
    key: "content_calendar",
    label: "Content Calendar",
    group: "Marketing",
    view: "The month calendar of scheduled posts with full script, hook, CTA and posting instructions.",
    edit: "Reschedule posts, edit posting instructions, and mark pieces as posted.",
  },
  {
    key: "content",
    label: "Content Command Center",
    group: "Marketing",
    view: "Each social and ad channel's reach and growth, and the leads and cash each one brought in.",
    edit: "Refresh channel numbers. Connecting Windsor.ai and picking channels is for owners and admins.",
  },
  {
    key: "sequences",
    label: "Story Sequences",
    group: "Marketing",
    view: "Weekly story sequence templates and their slide plans.",
    edit: "Create, rewrite and schedule story sequences.",
  },
  {
    key: "copy",
    label: "Client DNA",
    group: "Marketing",
    view: "C4's client profile, positioning, and offer/ticket configuration.",
    edit: "Edit client DNA and extract voice fingerprints.",
  },
  {
    key: "vsl",
    label: "VSL Analytics",
    group: "Marketing",
    view: "Wistia metrics, retention KPIs, transcript timeline and drop-off analysis.",
    edit: "Import metrics, edit scripts / transcripts and run bottleneck analysis.",
  },
  {
    key: "webinar_analytics",
    label: "Webinar Analytics",
    group: "Marketing",
    view: "Acquisition, attendance and revenue metrics for every webinar.",
    edit: "Import/link acquisition spend and webinar-provider metrics.",
  },
  {
    key: "attribution",
    label: "Attribution",
    group: "Marketing",
    sensitive: true,
    view: "First-touch content → lead → call → cash joins, so you can see which post produced revenue.",
    edit: "Adjust attribution mapping and save attribution segments.",
  },
  {
    key: "traffic",
    label: "Traffic",
    group: "Marketing",
    view: "Traffic source performance and volume trends.",
    edit: "Add, rename or deactivate traffic sources.",
  },
  {
    key: "outreach",
    label: "Messaging (Email & SMS)",
    group: "Marketing",
    view: "Recipient lists and the send queue with delivery status.",
    edit: "Create lists, compose, schedule and queue email / SMS blasts.",
  },
  {
    key: "onboarding",
    label: "Mentee Onboarding",
    group: "Mentees",
    view: "Intake responses with bottleneck / double-down signals and the aggregate insight panel.",
    edit: "Send intake links and run AI intake analysis.",
  },
  {
    key: "fulfillment",
    label: "Mentee Results",
    group: "Mentees",
    view: "Logged mentee wins, screenshots and magnitude.",
    edit: "Add, edit and delete wins (these also feed Client DNA proof memory).",
  },
  {
    key: "payments",
    label: "Payments",
    group: "Payments",
    sensitive: true,
    view: "Master payment ledger — every payment with processor, payment type (deposit / installment / PIF / renewal), cash collected vs. contract value, real catalog-linked payment-plan structure, and ticket tier, company-wide — plus the full mentee roster, renewal pipeline, health/at-risk tracking, and retention analytics (formerly the separate Mentees & Renewals page).",
    edit: "Manually log processor, payment type, and failure reason on individual payment records; edit mentee records, financial terms at intake, renewal stage and notes.",
  },
  {
    key: "weekly_report",
    label: "Weekly Report",
    group: "Reporting",
    sensitive: true,
    view: "Cash, calls, funnel, content, rep performance, client health and hiring pipeline for the past 7 days, reused from the same numbers each module already computes.",
    edit: "Send the report to your connected Discord/Slack/n8n channel.",
  },
  {
    key: "integrations",
    label: "Integrations",
    group: "System",
    sensitive: true,
    view: "The catalogue of every outside system this workspace reads from or writes to, and the live state of each connector.",
    edit: "Connect and disconnect integrations, and rotate their secrets.",
  },
  {
    key: "events",
    label: "Event Bus",
    group: "System",
    sensitive: true,
    view: "Raw event stream and webhook delivery log.",
    edit: "Replay events and manage webhook subscriptions.",
  },
];

/** Route path → resource key — the one place that decides what a URL is
 * "gated as," reused by both the sidebar's nav filtering and the real
 * route-level access gate (RouteAccessGate in resource-gate.tsx), so the
 * two can never drift into showing a nav item for a page the route gate
 * then blocks (or vice versa). A path with no entry here (e.g. /settings,
 * /permissions, /login) is intentionally NOT resource-gated — either a
 * personal-account page every signed-in user needs regardless of role, or
 * already hard-gated its own way. `/content`'s ?section= anchors (main
 * hub, cash & leads, each channel) are the same page, so they share
 * "content". */
export const PATH_TO_RESOURCE: Record<string, string> = {
  "/home": "home",
  "/dashboard": "dashboard",
  "/crm": "crm",
  "/inbox": "inbox",
  "/automations": "automations",
  "/sms-blasts": "sms_blasts",
  "/leads": "leads",
  "/links": "links",
  "/eod-reports": "eod_reports",
  "/dm-setter": "dm_setter",
  "/inbound-dialer": "inbound_dialer",
  "/closer": "closer",
  "/team": "team",
  "/team-calendar": "team_calendar",
  "/hiring": "hiring",
  "/content-calendar": "content_calendar",
  "/content": "content",
  "/sequences": "sequences",
  "/copy": "copy",
  "/vsl": "vsl",
  "/webinar-analytics": "webinar_analytics",
  "/attribution": "attribution",
  "/traffic": "traffic",
  "/outreach": "outreach",
  "/onboarding": "onboarding",
  "/fulfillment": "fulfillment",
  "/payments": "payments",
  "/weekly-report": "weekly_report",
  "/integrations": "integrations",
  "/events": "events",
};

export const ROLES = [
  "admin",
  "sales_manager",
  "growth_ops",
  "setter",
  "inbound_dialer",
  "closer",
  "viewer",
] as const;
export type ManagedRole = (typeof ROLES)[number];

/** The database's own role enum, the ground truth for what can be stored. */
export type AppRole = Database["public"]["Enums"]["app_role"];

/**
 * The roles an admin can actually grant, for the request-access form and the
 * approval dropdown on Team.
 *
 * The `readonly AppRole[]` annotation is load-bearing, not decoration: it makes
 * "is every ManagedRole a real app_role value?" a compile error instead of a
 * runtime one. Without it the two sets silently diverged — `sales_manager`,
 * `growth_ops` and `inbound_dialer` were offered on the public request-access
 * form while missing from the enum, so choosing any of them failed inside
 * submit_membership_request(). Fixed in
 * 20260924210000_app_role_enum_alignment.sql; this annotation is what stops it
 * recurring. `owner` and `va` are deliberately absent — `owner` is the
 * bootstrap role for a workspace's first member and is not grantable through
 * the UI.
 */
export const ASSIGNABLE_ROLES: readonly AppRole[] = ROLES;

/**
 * Narrows the plain string a Radix Select hands back to the enum. Reads the
 * allowed set from the generated `Constants` rather than a second hand-written
 * list, so it tracks `app_role` automatically.
 */
export const isAppRole = (v: string): v is AppRole =>
  (Constants.public.Enums.app_role as readonly string[]).includes(v);

/* ------------------------------------------------------------------ */
/* More than one role per person                                       */
/* ------------------------------------------------------------------ */

/**
 * The rep roles a person can hold several of — a closer who also dials, a
 * setter who also closes, or all three. Every other role is one-per-person:
 * nobody is both a sales manager and a viewer. Mirrors the check on
 * memberships.additional_roles (20261120090000_multi_role_members.sql).
 */
export const REP_ROLES = ["setter", "inbound_dialer", "closer"] as const;
export type RepRole = (typeof REP_ROLES)[number];
export const isRepRole = (r: string): r is RepRole => (REP_ROLES as readonly string[]).includes(r);

/** Which rep role leads when someone holds several and has no other role —
 *  it decides their Home dashboard. The later step in the funnel wins. */
const REP_PRIMARY_ORDER: readonly RepRole[] = ["closer", "inbound_dialer", "setter"];

export type SplitRoles =
  { ok: true; primary: AppRole; additional: RepRole[] } | { ok: false; error: string };

/**
 * A set of picked roles as what the database stores: one primary role plus
 * extra rep roles.
 *
 *   - At most one non-rep role (admin, sales manager, growth ops, viewer…);
 *     when there is one it is the primary and any rep roles are extras.
 *   - Viewer is read-only, so it cannot be combined with a rep role.
 *   - Rep roles only: the primary is the furthest along the funnel
 *     (closer, then dialer, then setter).
 */
export function splitRoles(roles: readonly string[]): SplitRoles {
  const unique = [...new Set(roles.filter(isAppRole))];
  if (!unique.length) return { ok: false, error: "Pick at least one role." };
  const others = unique.filter((r) => !isRepRole(r));
  const reps = REP_PRIMARY_ORDER.filter((r) => unique.includes(r));
  if (others.length > 1) {
    return {
      ok: false,
      error: `Pick only one of ${others.map((r) => roleLabel(r)).join(" / ")}. DM setter, dialer and closer can be combined.`,
    };
  }
  if (others[0] === "viewer" && reps.length) {
    return { ok: false, error: "Viewer is read-only, so it can't be combined with a rep role." };
  }
  if (others.length) return { ok: true, primary: others[0], additional: reps };
  return { ok: true, primary: reps[0], additional: reps.slice(1) };
}

/**
 * Clicking a role in a picker. Rep roles toggle freely; the other roles are
 * one-at-a-time, so picking one replaces whichever other one was picked; and
 * Viewer clears the rep roles (it is read-only). Keeps the picker's state
 * something splitRoles accepts, so a picker can never build an invalid set.
 */
export function toggleRole(current: readonly AppRole[], role: AppRole): AppRole[] {
  if (current.includes(role)) return current.filter((r) => r !== role);
  if (isRepRole(role)) return [...current.filter((r) => r !== "viewer"), role];
  const reps = current.filter(isRepRole);
  return role === "viewer" ? ["viewer"] : [role, ...reps];
}

/** Every role someone holds: the primary first, then the extras. */
export function allRoles(
  role: string | null | undefined,
  additional: readonly string[] | null | undefined,
): AppRole[] {
  const out: AppRole[] = [];
  for (const r of [role, ...(additional ?? [])])
    if (r && isAppRole(r) && !out.includes(r)) out.push(r);
  return out;
}

/** A person with several roles may do anything any one of them may. */
export function unionPerm(
  roles: readonly string[],
  permFor: (role: string) => { can_view: boolean; can_edit: boolean },
): { can_view: boolean; can_edit: boolean } {
  let can_view = false;
  let can_edit = false;
  for (const r of roles) {
    const p = permFor(r);
    can_view ||= p.can_view;
    can_edit ||= p.can_edit;
  }
  return { can_view, can_edit };
}

/** "DM setter + Closer". */
export function rolesLabel(roles: readonly string[]): string {
  return roles.map(roleLabel).join(" + ");
}

function roleLabel(r: string): string {
  if (r === "owner") return "Owner";
  return (ROLE_LABELS as Record<string, string>)[r] ?? r;
}

export const ROLE_LABELS: Record<ManagedRole, string> = {
  admin: "Admin",
  sales_manager: "Sales manager",
  growth_ops: "Growth ops",
  setter: "DM setter",
  inbound_dialer: "Dialer",
  closer: "Closer",
  viewer: "Viewer",
};

export const ROLE_BLURBS: Record<ManagedRole, string> = {
  admin: "Full operator access — money, personnel and integrations.",
  sales_manager: "Runs the sales floor: leads, reps, team, hiring.",
  growth_ops:
    "Full operator access, same as owner — content, personnel, payments, hiring, reporting and the event bus, plus the only role (besides the owner) trusted to manually correct EOD reports, rep dashboards, and payment records when automation misses.",
  setter: "Own DM pipeline and lead notes only.",
  inbound_dialer: "Own inbound call queue, callbacks and lead notes only.",
  closer: "Own calls, cash logging, payment context and booked-lead context only.",
  viewer: "Read-only observer — no edits anywhere.",
};

/** The manual-backfill resource set — lets someone correct or fill in a KPI
 * card's underlying row when an automated log/import fails. Deliberately
 * exclusive to growth_ops/owner (per explicit instruction: "only I should be
 * able to access the edit feature — not even the admin") — admin's normal
 * full-access grant below carves these back out to read-only. Narrowed from
 * an earlier, wider list: admin regained edit rights on Mentee
 * Onboarding/Results, so only the rep-activity-logging and payment-record
 * surfaces stay admin-exclusive-to-growth-ops. */
const GROWTH_OPS_BACKFILL_RESOURCES = [
  "eod_reports",
  "dm_setter",
  "inbound_dialer",
  "closer",
  "payments",
];

/** What a non-manager rep (setter/inbound_dialer/closer) — and, read-only,
 * a plain viewer — can already reach today (mirrors app-sidebar.tsx's own
 * RESTRICTED_ALLOW route set, the thing that actually gates their nav).
 * Kept as one shared list so the two never drift apart again: a rep sees
 * their own dashboard for logging, everyone's rep dashboards + Team/Team
 * Calendars for context, and Home/Onboarding/Fulfillment as reference. VSL
 * Analytics and Content Calendar were removed from rep visibility — those
 * are marketing-reference surfaces now scoped to managers/growth ops only. */
const REP_VISIBLE_RESOURCES = [
  "home",
  "dashboard",
  "crm",
  "inbox",
  "leads",
  "links",
  "team",
  "team_calendar",
  "dm_setter",
  "inbound_dialer",
  "closer",
  "eod_reports",
  "onboarding",
  "fulfillment",
];

/** Sales manager's real, narrowed view — runs the sales floor (reps, leads,
 * hiring, team) plus enough money/marketing-performance visibility to do the
 * job, but no longer touches Content/Copy/Sequences/Attribution/Traffic/
 * Messaging at all (that's growth ops' exclusive marketing domain now). */
const SALES_MANAGER_VISIBLE = [
  "home",
  "dashboard",
  "live_activity",
  "crm",
  "inbox",
  "automations",
  "sms_blasts",
  "leads",
  "links",
  "eod_reports",
  "dm_setter",
  "inbound_dialer",
  "closer",
  "team",
  "team_calendar",
  "hiring",
  "vsl",
  "webinar_analytics",
  "onboarding",
  "fulfillment",
  "payments",
  "weekly_report",
];

/** Of what sales manager can see, what they can actually change — narrower
 * than view: they run people and pipeline (reps, leads, team, hiring,
 * mentee onboarding/results), but no longer edit Main Hub, Payments, VSL,
 * Webinar Analytics or Weekly Report — those stay read-only reference for
 * them even though they're visible. */
const SALES_MANAGER_EDITABLE = [
  "crm",
  "inbox",
  "automations",
  "sms_blasts",
  "leads",
  "links",
  "eod_reports",
  "dm_setter",
  "inbound_dialer",
  "closer",
  "team",
  "team_calendar",
  "hiring",
  "onboarding",
  "fulfillment",
];

/** Sensible starting point when no explicit row exists yet. */
export function defaultPerm(
  role: string,
  resource: string,
): { can_view: boolean; can_edit: boolean } {
  switch (role) {
    case "owner":
      // The account holder — always full access, no carve-out (unlike
      // admin below). "Owners always keep full access" is an existing,
      // literal promise made in the Access Control UI's own copy.
      return { can_view: true, can_edit: true };
    case "admin":
      // Full access everywhere EXCEPT the backfill resource set, which is
      // deliberately exclusive to growth_ops/owner — admin can still view
      // these (running the business), just not log/correct data through
      // them.
      return {
        can_view: true,
        can_edit: !GROWTH_OPS_BACKFILL_RESOURCES.includes(resource),
      };
    case "growth_ops":
      // Full operator access, same as owner — the only role (besides
      // owner) trusted with the backfill resource set above, and now also
      // trusted with everything else: content, personnel, hiring, payments,
      // weekly report and the event bus. Nothing is carved out for this
      // role — it is a second full-access seat, deliberately.
      return { can_view: true, can_edit: true };
    case "sales_manager":
      return {
        can_view: SALES_MANAGER_VISIBLE.includes(resource),
        can_edit: SALES_MANAGER_EDITABLE.includes(resource),
      };
    case "setter":
      return {
        can_view: REP_VISIBLE_RESOURCES.includes(resource),
        can_edit: ["inbox", "leads", "links", "dm_setter", "eod_reports"].includes(resource),
      };
    case "inbound_dialer":
      return {
        can_view: REP_VISIBLE_RESOURCES.includes(resource),
        can_edit: ["inbox", "leads", "links", "inbound_dialer", "eod_reports"].includes(resource),
      };
    case "closer":
      // Closer sees everything a rep sees, plus Payments (so they can see
      // real cash-collected context on their own deals), and can edit Team
      // Calendars (so they can manage their own booked-call confirmations)
      // on top of their usual own-dashboard/leads/EOD editing.
      return {
        can_view: REP_VISIBLE_RESOURCES.includes(resource) || resource === "payments",
        can_edit: ["inbox", "leads", "links", "closer", "eod_reports", "team_calendar"].includes(
          resource,
        ),
      };
    default: // viewer — same reach as a rep, but read-only everywhere.
      return { can_view: REP_VISIBLE_RESOURCES.includes(resource), can_edit: false };
  }
}

export const PRESETS = [
  { key: "full", label: "Full access", apply: () => ({ can_view: true, can_edit: true }) },
  { key: "view", label: "View only", apply: () => ({ can_view: true, can_edit: false }) },
  { key: "none", label: "No access", apply: () => ({ can_view: false, can_edit: false }) },
] as const;

/**
 * Someone's effective permission on a resource, the same way the app's
 * Access Control resolves it: a per-member override wins, otherwise each of
 * their roles' explicit row (or that role's default), unioned. Shared by
 * the client hook and server-side checks so the two can't disagree.
 */
export function effectivePerm(
  roles: readonly string[],
  resource: string,
  memberOverride: { can_view: boolean; can_edit: boolean } | null,
  roleRows: readonly { role: string; resource: string; can_view: boolean; can_edit: boolean }[],
): { can_view: boolean; can_edit: boolean } {
  if (memberOverride)
    return { can_view: memberOverride.can_view, can_edit: memberOverride.can_edit };
  return unionPerm(roles, (r) => {
    const row = roleRows.find((x) => x.role === r && x.resource === resource);
    return row ? { can_view: row.can_view, can_edit: row.can_edit } : defaultPerm(r, resource);
  });
}
