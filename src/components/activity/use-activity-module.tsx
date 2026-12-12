/* eslint-disable @typescript-eslint/no-explicit-any -- legacy dynamic Supabase rows in this shared module */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCommissions } from "@/hooks/use-commissions";
import { payoutFor, teamPayout } from "@/lib/commissions";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentOrg, useAuth } from "@/hooks/use-auth";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import { useServerFn } from "@tanstack/react-start";
import { getHistoricalFxRatesFn } from "@/lib/fx.functions";
import { collectFxPairs, sumNormalizedCents } from "@/lib/currency";
import type { DateRange } from "@/components/date-range-picker";
import { useDateRange } from "@/hooks/use-date-range";
import { useMemo, useState, useEffect, useCallback } from "react";
import { useSearch, useNavigate } from "@tanstack/react-router";
import { mockLeads, mockLeadResponseEvents } from "@/lib/dev-mock-data";
import { toast } from "sonner";
import { ALL_MEMBERS } from "@/components/team-member-filter";
import { usePagination } from "@/components/glass-table";
import { FunnelInstrument } from "@/components/funnel-instrument";
import { MoneyInstrument, type MoneyPoint } from "@/components/money-instrument";
import { VerifiedCashStrip } from "@/components/rep-cash";
import { KpiBand, type KpiBandItem } from "@/components/kpi-band";
import { RateSmallMultiples, type RateChartSpec } from "@/components/rate-small-multiples";
import { MetricDetailPanel, type DetailColumn } from "@/components/metric-detail-panel";
import { type ObjectionEntry, type FaqVideoLite } from "@/components/objection-instrument";
import { scoreText, pickTop, type MechanismKey } from "@/lib/content-mechanisms";
import { normalizeSocialPlatform, SOCIAL_PLATFORMS, platformMatches } from "@/lib/social-platform";
import { useWebinars } from "@/hooks/use-webinars";
import {
  ALL_WEBINARS_FILTER,
  matchesWebinarFilter,
  type WebinarFilterValue,
} from "@/lib/webinar-filter";
import { evaluateAttributionEvidence } from "@/lib/acquisition";
import {
  buildSpeedToLeadQueue,
  calculateSpeedToLead,
  compareSpeedBuckets,
  filterSpeedEvents,
  speedDistribution,
  speedToLeadSlaForWindow,
  type SpeedToLeadQueueItem,
} from "@/lib/speed-to-lead";
import { dailySeries, seriesRatePoints, priorPeriod, pctDelta, rateDelta } from "@/lib/trend";
import {
  computeDisqualified,
  disqualifiedCountBySetter,
  type DqLeadRow,
  type DqCallRow,
} from "@/lib/disqualification";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { buildDemoCoreDataset } from "@/lib/demo-fixtures";
import {
  deriveCap,
  deriveWorking,
  deriveMoneyCap,
  deriveMoneyWorking,
  type FunnelStage,
} from "@/lib/funnel-derivation";
import {
  getWorkspaceSettingsFn,
  DEFAULT_WORKSPACE_SETTINGS,
} from "@/lib/workspace-settings.functions";
import { clusterObjectionsFn } from "@/lib/objection-clustering.functions";
import { markLeadDialedFn } from "@/lib/lead-dial-attempts.functions";
import { useMoney } from "@/hooks/use-money";
import { applyObjectionClusters } from "@/lib/objection-clustering";
import { fetchRepKpiTargets } from "@/lib/rep-kpi-targets";
import {
  KPI_DEFINITIONS,
  computeTargetProgress,
  currentTargetsAsOf,
  periodWindow,
  type KpiRole,
  type TargetPeriod,
} from "@/lib/kpi-targets";
import {
  actualFromSetterActivity,
  sliceSetterActivityToWindow,
  type SetterActivityActualRow,
} from "@/lib/rep-kpi-actuals";
import {
  NUM,
  buildSetterMetrics,
  buildDialerMetrics,
  demoSetterActivityRows,
  type Props,
  type ActivityLbPerson,
  type CallbackRow,
} from "./activity-shared";

/** Everything ActivityModule computes before it renders, moved here unchanged. */
export function useActivityModule({ role, title, subtitle }: Props) {
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const { devBypass } = useAuth();
  // `role` ("dm_setter" | "inbound_dialer") is already the exact resource
  // key Access Control uses for this page — real edit enforcement, not just
  // hiding the page.
  const { getPerm } = useResourcePermissions();
  const canLogDay = getPerm(role).can_edit;
  const { demoMode } = useDemoMode();
  const qc = useQueryClient();
  const money = useMoney();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<
    | { kind: "reach" | "close"; index: number }
    | { kind: "money"; metric?: "cash" | "revenue" }
    // Daily aggregate rows (setter_activity/inbound_dialer), not per-message
    // records — this schema has no per-DM/per-link row, only day-level
    // rollups, so the drilldown honestly shows which days contributed to the
    // count rather than fabricating individual message records.
    | { kind: "activity"; field: string; label: string }
    | null
  >(null);
  // Disqualified Leads tile drilldown — separate from `selected` above since
  // it shows real per-lead rows, not setter_activity day-aggregates, and
  // needs its own column shape (Priority 2).
  const [dqPanelOpen, setDqPanelOpen] = useState(false);

  const settingsFn = useServerFn(getWorkspaceSettingsFn);
  const { data: workspaceSettings } = useQuery({
    queryKey: ["workspace-settings", orgId, devBypass],
    enabled: devBypass || !!orgId,
    queryFn: () =>
      devBypass
        ? Promise.resolve(DEFAULT_WORKSPACE_SETTINGS)
        : settingsFn({ data: { orgId: orgId! } }),
  });
  const minCapSample =
    workspaceSettings?.funnel_instrument.minCapSample ??
    DEFAULT_WORKSPACE_SETTINGS.funnel_instrument.minCapSample;
  // Command palette's "Log Day" quick action lands here with ?action=log-day.
  const actionSearch = useSearch({ strict: false }) as { action?: string };
  const paletteNav = useNavigate();
  useEffect(() => {
    if (actionSearch.action === "log-day" && canLogDay) {
      setOpen(true);
      paletteNav({ search: {} as never, replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionSearch.action]);
  const { range } = useDateRange();
  const [member, setMember] = useState<string>(ALL_MEMBERS);
  const [platformFilter, setPlatformFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [webinarFilter, setWebinarFilter] = useState<WebinarFilterValue>(ALL_WEBINARS_FILTER);
  const { webinars, paidWebinars, organicWebinars, unclassifiedWebinars, webinarsById } =
    useWebinars();
  const [speedWeekday, setSpeedWeekday] = useState("all");
  const [speedTimeWindow, setSpeedTimeWindow] = useState("all");
  const [speedRep, setSpeedRep] = useState("all");
  const [speedCampaign, setSpeedCampaign] = useState("all");
  const [speedSlaSelected, setSpeedSlaSelected] = useState<"within" | "outside" | null>(null);
  const isDialer = role === "inbound_dialer";
  const commissions = useCommissions();
  const roleRatePct = isDialer ? commissions.dialerPct : commissions.setterPct;
  // Part C3 — leaderboard's own metric selector + independent date range,
  // defaulting to inherit the page range until explicitly overridden.
  const [lbMetric, setLbMetric] = useState<string>("cash");
  const [lbOverride, setLbOverride] = useState<DateRange | null>(null);
  const lbRange = lbOverride ?? range;
  const lbMetrics = useMemo(
    () => (isDialer ? buildDialerMetrics(money) : buildSetterMetrics(money)),
    [isDialer, money],
  );

  const { data: allRows } = useQuery({
    queryKey: ["activity", role, orgId, range.from, range.to, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (demoMode) return demoSetterActivityRows(role, range.from, range.to);
      const { data, error } = await supabase
        .from("setter_activity")
        .select("*")
        .eq("org_id", orgId!)
        .eq("role", role)
        .gte("activity_date", range.from)
        .lte("activity_date", range.to)
        .order("activity_date", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });

  // Rep KPI Target Engine (Priority 2) — "as of today," independent of this
  // page's own `range` (which stays a separate, historical-browsing concept;
  // see kpi-targets.ts's periodWindow doc comment on why the two are kept
  // apart). One org+role-scoped fetch of this month's raw rows; each target
  // slices its own daily/weekly/monthly window out of the same batch.
  const targetAnchor = new Date().toISOString().slice(0, 10);
  const targetWindowStart = `${targetAnchor.slice(0, 7)}-01`;
  const { data: repKpiTargetsRaw } = useQuery({
    queryKey: ["rep-kpi-targets", orgId, role],
    enabled: !!orgId && !devBypass,
    queryFn: () => fetchRepKpiTargets(orgId!, role as KpiRole),
  });
  const { data: targetActivityRows = [] } = useQuery({
    queryKey: ["target-activity-rows", orgId, role, targetWindowStart, targetAnchor],
    enabled: !!orgId && !devBypass,
    queryFn: async (): Promise<SetterActivityActualRow[]> => {
      const { data, error } = await supabase
        .from("setter_activity")
        .select(
          "team_member_name, activity_date, outbound_dms_sent, inbound_dms_sent, replies, qualified_convos, calls_on_calendar, live_calls, dials, connections, leads_contacted",
        )
        .eq("org_id", orgId!)
        .eq("role", role)
        .gte("activity_date", targetWindowStart)
        .lte("activity_date", targetAnchor)
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as SetterActivityActualRow[];
    },
  });
  // Remediation (metric-dictionary audit, SALE-0320): speed_to_lead_sla_pct
  // is event-based (lead_response_events), not a setter_activity column sum
  // — actualFromSetterActivity can never compute it. This bridges the
  // Targets card to the SAME canonical calculation the page's own
  // Speed-to-Lead section uses (speedDistribution() from speed-to-lead.ts,
  // same 5-minute threshold — see speedSummary below), scoped to each
  // target's own calendar period window (not the page's date-range picker —
  // periodWindow(), the same function every other target uses) and to the
  // selected rep specifically.
  //
  // Identity bridge: the Targets card's `member` is a display name
  // (setter_activity.team_member_name); lead_response_events.rep_id is a
  // uuid. team_members.user_id is the real, deterministic link between them
  // (populated at role-assignment time — 20260916150100_inbound_dialer_role_
  // wiring.sql) — resolved here rather than matching by name, which is not
  // a relationship this repo treats as reliable identity (see Task 4).
  const { data: teamMemberRows = [] } = useQuery({
    queryKey: ["target-team-members", orgId, role],
    enabled: !!orgId && !devBypass && role === "inbound_dialer",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("team_members" as never)
        .select("name, user_id")
        .eq("org_id", orgId!)
        .eq("role", role);
      if (error) throw error;
      return (data ?? []) as { name: string; user_id: string | null }[];
    },
  });
  const { data: targetSpeedEvents = [] } = useQuery({
    queryKey: ["target-speed-events", orgId, targetWindowStart, targetAnchor],
    enabled: !!orgId && !devBypass && role === "inbound_dialer",
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("lead_response_events")
        .select("lead_created_at,lead_assigned_at,first_attempt_at,rep_id")
        .eq("org_id", orgId!)
        .gte("lead_created_at", `${targetWindowStart}T00:00:00`)
        .lte("lead_created_at", `${targetAnchor}T23:59:59`)
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as {
        lead_created_at: string | null;
        lead_assigned_at: string | null;
        first_attempt_at: string | null;
        rep_id: string | null;
      }[];
    },
  });
  const speedToLeadSlaActual = (teamMemberName: string, period: TargetPeriod): number | null => {
    const userId = teamMemberRows.find((m) => m.name === teamMemberName)?.user_id;
    if (!userId) return null; // no deterministic identity link for this rep yet
    const window = periodWindow(period, targetAnchor);
    const repEvents = targetSpeedEvents
      .filter((e) => e.rep_id === userId)
      .map((e) => ({
        leadCreatedAt: e.lead_created_at,
        leadAssignedAt: e.lead_assigned_at,
        firstAttemptAt: e.first_attempt_at,
      }));
    return speedToLeadSlaForWindow(repEvents, window.start, window.end);
  };
  const currentTargetsForRole = useMemo(
    () => currentTargetsAsOf(repKpiTargetsRaw ?? [], targetAnchor),
    [repKpiTargetsRaw, targetAnchor],
  );
  // One card per catalogue KPI for the currently-selected rep — "No target
  // configured" is shown explicitly rather than omitting the metric, so it's
  // visible which KPIs still lack a target (Priority 12).
  // Remediation (metric-dictionary audit, SALE-0320): speed_to_lead_sla_pct
  // is the one KPI_DEFINITIONS entry that can't be answered from
  // setter_activity — route it to speedToLeadSlaActual() instead of the
  // generic column-sum path. Every other metric key is unaffected.
  const actualForTargetMetric = (
    rows: SetterActivityActualRow[],
    teamMemberName: string,
    metricKey: string,
    period: TargetPeriod,
  ): number | null =>
    metricKey === "speed_to_lead_sla_pct"
      ? speedToLeadSlaActual(teamMemberName, period)
      : actualFromSetterActivity(rows, teamMemberName, metricKey);
  const memberTargetCards = useMemo(() => {
    if (member === ALL_MEMBERS) return [];
    const forMember = currentTargetsForRole.filter((t) => t.teamMemberName === member);
    return KPI_DEFINITIONS[role as KpiRole].flatMap((def) => {
      const matches = forMember.filter((t) => t.metricKey === def.key);
      if (matches.length === 0) {
        return [
          {
            key: def.key,
            label: def.label,
            progress: computeTargetProgress({
              format: def.format,
              period: "monthly",
              anchorISODate: targetAnchor,
              targetValue: null,
              actualValue: actualForTargetMetric(targetActivityRows, member, def.key, "monthly"),
            }),
          },
        ];
      }
      return matches.map((t) => {
        const window = periodWindow(t.period, targetAnchor);
        const sliced = sliceSetterActivityToWindow(targetActivityRows, window.start, window.end);
        return {
          key: `${def.key}-${t.period}`,
          label: def.label,
          progress: computeTargetProgress({
            format: def.format,
            period: t.period,
            anchorISODate: targetAnchor,
            targetValue: t.targetValue,
            actualValue: actualForTargetMetric(sliced, member, def.key, t.period),
          }),
        };
      });
    });
  }, [
    member,
    currentTargetsForRole,
    targetActivityRows,
    role,
    targetAnchor,
    teamMemberRows,
    targetSpeedEvents,
  ]);

  // Active leads available to dial, split by ticket tier (spec section 4).
  // "Active" = not yet closed/disqualified/ghosted/no-show — still workable.
  const OPEN_LEAD_STATUSES = [
    "dm_received",
    "qualified",
    "pre_call_assets_sent",
    "call_booked",
    "follow_up",
  ] as const;
  const { data: dialableLeads = [] } = useQuery({
    queryKey: ["dialable-leads", orgId, devBypass, demoMode, range.from, range.to],
    enabled: isDialer && !!orgId,
    queryFn: async () => {
      if (demoMode) {
        const demo = buildDemoCoreDataset();
        const dialerIds = new Set(demo.teamMembers.filter((m) => m.role === role).map((m) => m.id));
        return demo.leads
          .filter(
            (l) =>
              dialerIds.has(l.assigned_setter_id) &&
              (OPEN_LEAD_STATUSES as readonly string[]).includes(l.status) &&
              l.created_at >= `${range.from}T00:00:00` &&
              l.created_at <= `${range.to}T23:59:59`,
          )
          .map((l) => ({
            id: l.id,
            ticket_tier: l.ticket_tier,
            status: l.status,
            full_name: l.full_name,
            email: l.email,
            phone: null as string | null,
            handle: l.handle,
            created_at: l.created_at,
            source_platform: l.source_platform,
            source_campaign: l.source_campaign,
            assigned_setter_id: l.assigned_setter_id,
            qualification_notes: null as string | null,
          }));
      }
      // Same reasoning as the callback lead search above: dev bypass has no
      // real Supabase session, so this — now an interactive drilldown
      // source, not just a passive count — needs a real filterable/openable
      // fallback rather than silently coming back empty.
      if (devBypass) {
        const now = Date.now();
        return mockLeads().map((lead, i) => ({
          id: lead.id,
          // Deliberately not the same modulo as mockLeads()'s own phone
          // assignment (i % 3) — otherwise "has a phone" and "unclassified"
          // would be perfectly correlated and no tiered lead would ever show
          // a phone number in this fallback.
          ticket_tier: i % 5 === 0 ? null : i % 2 === 0 ? "high" : "low",
          status: OPEN_LEAD_STATUSES[i % OPEN_LEAD_STATUSES.length],
          full_name: lead.full_name,
          email: lead.email,
          phone: lead.phone,
          handle: lead.handle,
          created_at: new Date(now - i * 36 * 3600 * 1000).toISOString(),
          source_platform: (lead as { source_connector?: string }).source_connector ?? null,
          source_campaign: null as string | null,
          assigned_setter_id: null as string | null,
          qualification_notes: null as string | null,
        }));
      }
      const { data, error } = await supabase
        .from("leads")
        .select(
          "id, ticket_tier, status, full_name, email, phone, handle, created_at, source_platform, source_campaign, assigned_setter_id, qualification_notes",
        )
        .eq("org_id", orgId!)
        .in("status", OPEN_LEAD_STATUSES)
        // A DM setter's lead (their link or claim) is theirs, not a dialer's.
        .is("dm_owned_via" as never, null)
        .gte("created_at", `${range.from}T00:00:00`)
        .lte("created_at", `${range.to}T23:59:59`);
      if (error) throw error;
      return data ?? [];
    },
  });
  // Ticket tiers are configured in Client DNA (offer_tiers), not hardcoded —
  // any number of tiers, not just high/low. Dev bypass mirrors the two tiers
  // the real migration seeds for every org, so the page behaves the same way.
  const { data: offerTiers = [] } = useQuery({
    queryKey: ["offer-tiers-dialer", orgId, devBypass],
    enabled: isDialer && !!orgId,
    queryFn: async () => {
      if (devBypass)
        return [
          { key: "low", label: "Low Ticket", sort_order: 1 },
          { key: "high", label: "High Ticket", sort_order: 2 },
        ];
      const { data, error } = await (supabase as any)
        .from("offer_tiers")
        .select("key, label, sort_order")
        .eq("org_id", orgId!)
        .order("sort_order");
      if (error) throw error;
      return (data ?? []) as { key: string; label: string; sort_order: number }[];
    },
  });
  // Resolves lead.assigned_setter_id (a team_members.id UUID) to a real
  // human name for the "Active leads available to dial" drilldown, which
  // previously showed a raw truncated UUID — org-wide, not role-scoped,
  // since an assigning setter isn't necessarily this page's own role.
  // Also backs the Disqualified Leads tile's setter attribution (Priority 2)
  // on both roles, hence `role` is fetched alongside id/name now.
  const { data: teamMembers = [] } = useQuery({
    queryKey: ["team-member-names", orgId, demoMode],
    enabled: !!orgId && !devBypass,
    queryFn: async () => {
      if (demoMode) return buildDemoCoreDataset().teamMembers;
      const { data, error } = await supabase
        .from("team_members" as never)
        .select("id, name, role")
        .eq("org_id", orgId!);
      if (error) throw error;
      return (data ?? []) as { id: string; name: string; role: string | null }[];
    },
  });
  const repNamesById = useMemo(
    () => Object.fromEntries(teamMembers.map((m) => [m.id, m.name])) as Record<string, string>,
    [teamMembers],
  );
  // team_members.id -> name, restricted to this page's own role (dm_setter
  // or inbound_dialer) — the roster whose owned leads count toward this
  // page's "All" disqualified total, and the name -> id lookup the member
  // filter uses to scope to one rep.
  const roleTeamMembers = useMemo(
    () => teamMembers.filter((m) => m.role === role),
    [teamMembers, role],
  );
  const setterIdsByName = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const m of roleTeamMembers) map.set(m.name, [...(map.get(m.name) ?? []), m.id]);
    return map;
  }, [roleTeamMembers]);
  // Speed-to-Lead rep filter options — this page's own roster (same
  // role-scoped list the member filter already uses), sorted by name.
  const speedRepOptions = useMemo(
    () => [...roleTeamMembers].sort((a, b) => a.name.localeCompare(b.name)),
    [roleTeamMembers],
  );

  // Disqualified Leads (Priority 2/3) — canonical source is `leads.status`/
  // `calls.status === "disqualified"` (see src/lib/disqualification.ts), not
  // a new self-reported setter_activity field (none exists, and a
  // self-report would double-count against the closer's own real record of
  // the same lead). Attribution follows `leads.assigned_setter_id` — the
  // lead's real set/booking owner — not who most recently messaged it.
  const dqRange = useMemo(() => priorPeriod(range.from, range.to), [range.from, range.to]);
  const fetchDqPeriod = async (from: string, to: string) => {
    const fromISO = `${from}T00:00:00`;
    const toISO = `${to}T23:59:59`;
    if (demoMode) {
      const demo = buildDemoCoreDataset();
      return {
        leads: demo.leads.filter((l) => l.created_at >= fromISO && l.created_at <= toISO),
        calls: demo.calls.filter((c) => c.created_at >= fromISO && c.created_at <= toISO),
      };
    }
    const [leadsRes, callsRes] = await Promise.all([
      supabase
        .from("leads")
        .select("id, status, assigned_setter_id, full_name, email, created_at")
        .eq("org_id", orgId!)
        .gte("created_at", fromISO)
        .lte("created_at", toISO),
      supabase
        .from("calls")
        .select("lead_id, status")
        .eq("org_id", orgId!)
        .not("lead_id", "is", null)
        .gte("created_at", fromISO)
        .lte("created_at", toISO),
    ]);
    if (leadsRes.error) throw leadsRes.error;
    if (callsRes.error) throw callsRes.error;
    return { leads: leadsRes.data ?? [], calls: callsRes.data ?? [] };
  };
  const { data: dqCurr = { leads: [], calls: [] } } = useQuery({
    queryKey: ["dq-leads", orgId, range.from, range.to, demoMode],
    enabled: !!orgId && !devBypass,
    queryFn: () => fetchDqPeriod(range.from, range.to),
  });
  const { data: dqPrev = { leads: [], calls: [] } } = useQuery({
    queryKey: ["dq-leads", orgId, dqRange.from, dqRange.to, demoMode],
    enabled: !!orgId && !devBypass,
    queryFn: () => fetchDqPeriod(dqRange.from, dqRange.to),
  });
  // This page's own roster (all dm_setter or all inbound_dialer ids) —
  // "All" sums only leads owned by a rep with this page's role, same as
  // every other tile on this page never mixes the two rosters together.
  const roleSetterIds = useMemo(() => new Set(roleTeamMembers.map((m) => m.id)), [roleTeamMembers]);
  const selectedSetterIds = useMemo(
    () => (member === ALL_MEMBERS ? null : new Set(setterIdsByName.get(member) ?? [])),
    [member, setterIdsByName],
  );
  const dqCountFor = useCallback(
    (period: { leads: DqLeadRow[]; calls: DqCallRow[] }) => {
      const bySetter = disqualifiedCountBySetter(period.leads, period.calls);
      let total = 0;
      for (const [setterId, count] of bySetter) {
        if (selectedSetterIds ? selectedSetterIds.has(setterId) : roleSetterIds.has(setterId)) {
          total += count;
        }
      }
      return total;
    },
    [selectedSetterIds, roleSetterIds],
  );
  const dqCount = useMemo(() => dqCountFor(dqCurr), [dqCurr, dqCountFor]);
  const prevDqCount = useMemo(() => dqCountFor(dqPrev), [dqPrev, dqCountFor]);
  // Leads owned by this page's roster (or the selected rep) that ended up
  // disqualified — the real records behind the tile, for the drilldown.
  const dqLeadRows = useMemo(() => {
    const { leadIds } = computeDisqualified(dqCurr.leads, dqCurr.calls);
    return dqCurr.leads.filter((l) => {
      if (!leadIds.has(l.id)) return false;
      const setterId = l.assigned_setter_id;
      if (!setterId) return false;
      return selectedSetterIds ? selectedSetterIds.has(setterId) : roleSetterIds.has(setterId);
    });
  }, [dqCurr, selectedSetterIds, roleSetterIds]);
  // Rate denominator = leads this roster/rep actually owns in range, never a
  // blind ÷ total org leads — the population actually eligible to be
  // disqualified by this setter/dialer specifically.
  const dqOwnedLeadCount = useMemo(
    () =>
      dqCurr.leads.filter((l) => {
        const setterId = l.assigned_setter_id;
        if (!setterId) return false;
        return selectedSetterIds ? selectedSetterIds.has(setterId) : roleSetterIds.has(setterId);
      }).length,
    [dqCurr, selectedSetterIds, roleSetterIds],
  );
  // Real first-dial-attempt state per lead — the same lead_response_events
  // pipeline Speed to Lead uses (Twilio "initiated" -> first_attempt,
  // "answered" -> first_connection). A lead is only removed from the
  // Available-to-Dial queue once a real attempt lands here — never merely
  // because it's assigned.
  const dialableLeadIds = useMemo(() => dialableLeads.map((l) => l.id), [dialableLeads]);
  const { data: dialableLeadEvents = [] } = useQuery({
    queryKey: ["dialable-lead-response-events", orgId, dialableLeadIds],
    enabled: isDialer && !!orgId && !devBypass && dialableLeadIds.length > 0,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("lead_response_events")
        .select("lead_id, first_attempt_at, first_connection_at")
        .eq("org_id", orgId!)
        .in("lead_id", dialableLeadIds);
      if (error) throw error;
      return data ?? [];
    },
  });
  const dialAttemptByLead = useMemo(() => {
    const map = new Map<
      string,
      { firstAttemptAt: string | null; firstConnectionAt: string | null }
    >();
    for (const e of dialableLeadEvents as any[]) {
      map.set(e.lead_id, {
        firstAttemptAt: e.first_attempt_at,
        firstConnectionAt: e.first_connection_at,
      });
    }
    return map;
  }, [dialableLeadEvents]);
  const availableDialableLeads = useMemo(
    () => dialableLeads.filter((l) => !dialAttemptByLead.get(l.id)?.firstAttemptAt),
    [dialableLeads, dialAttemptByLead],
  );
  const markDialedFn = useServerFn(markLeadDialedFn);
  const markDialedMutation = useMutation({
    mutationFn: async (leadId: string) => {
      if (devBypass || !orgId) return;
      await markDialedFn({ data: { org_id: orgId, lead_id: leadId } });
    },
    onSuccess: () => {
      if (!devBypass) {
        qc.invalidateQueries({ queryKey: ["dialable-lead-response-events"] });
        qc.invalidateQueries({ queryKey: ["speed-to-lead"] });
      }
      toast.success("Marked as dialed");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  // Tile counts reflect the true Available-to-Dial queue (no first_attempt_at
  // yet). The drilldown table below shows the tier's full open pipeline —
  // including already-dialed leads — with a per-row dial status instead, so
  // reps can see where each lead actually is, not just who's left to call.
  const ticketTierSplit = useMemo(() => {
    const byTier = offerTiers.map((t) => ({
      ...t,
      count: availableDialableLeads.filter((l) => l.ticket_tier === t.key).length,
    }));
    const known = new Set(offerTiers.map((t) => t.key));
    const unclassified = availableDialableLeads.filter(
      (l) => !l.ticket_tier || !known.has(l.ticket_tier),
    ).length;
    return { byTier, unclassified, total: availableDialableLeads.length };
  }, [availableDialableLeads, offerTiers]);
  const [activeLeadsTier, setActiveLeadsTier] = useState<string | null>(null);
  const activeLeadsDrilldownRows = useMemo(
    () => dialableLeads.filter((l) => l.ticket_tier === activeLeadsTier),
    [dialableLeads, activeLeadsTier],
  );
  // Appointment quality (spec section 4) — booking-outcome quality is org-wide
  // (calls have no "booking dialer" column, only closer/setter), scoped to
  // the page's date range via scheduled_for.
  const { data: rangeCalls = [] } = useQuery({
    queryKey: ["dialer-appointment-quality", orgId, range.from, range.to, demoMode],
    enabled: isDialer && !!orgId,
    queryFn: async () => {
      if (demoMode) {
        const demo = buildDemoCoreDataset();
        return demo.calls
          .filter(
            (c) =>
              c.scheduled_for >= `${range.from}T00:00:00` &&
              c.scheduled_for <= `${range.to}T23:59:59`,
          )
          .map((c) => ({
            id: c.id,
            status: c.status,
            cancelled: false,
            no_show_recovered: false,
            recovered_from_call_id: null as string | null,
            scheduled_for: c.scheduled_for,
          }));
      }
      const { data, error } = await supabase
        .from("calls")
        .select("id, status, cancelled, no_show_recovered, recovered_from_call_id, scheduled_for")
        .eq("org_id", orgId!)
        .gte("scheduled_for", `${range.from}T00:00:00`)
        .lte("scheduled_for", `${range.to}T23:59:59`);
      if (error) throw error;
      return data ?? [];
    },
  });
  const appointmentQuality = useMemo(() => {
    const total = rangeCalls.length;
    const cancelled = rangeCalls.filter((c) => c.cancelled).length;
    const rescheduled = rangeCalls.filter((c) => c.status === "rescheduled").length;
    const noShows = rangeCalls.filter((c) => c.status === "no_show");
    // Recovered = either explicitly flagged, or a later call links back to it
    // via recovered_from_call_id (set when the closer logs the follow-up call).
    const recovered = noShows.filter(
      (c) => c.no_show_recovered || rangeCalls.some((c2) => c2.recovered_from_call_id === c.id),
    ).length;
    return {
      total,
      cancellationRate: total ? (cancelled / total) * 100 : null,
      rescheduleRate: total ? (rescheduled / total) * 100 : null,
      noShowRate: total ? (noShows.length / total) * 100 : null,
      noShowRecoveryRate: noShows.length ? (recovered / noShows.length) * 100 : null,
    };
  }, [rangeCalls]);
  // Remediation (metric-dictionary audit, SALE-0331/0332): calls.duration_seconds/
  // talk_seconds are populated only by the Closer's manual "Log a sales call"
  // dialog — this org-wide query has no per-role filter (calls has no
  // "booking dialer" column), so a raw average here would misattribute
  // Closer-logged durations to Inbound Dialer. Investigated crm_call_sessions
  // (the real Twilio-backed call-session table, 20260822140000_crm_
  // communications_foundation.sql) as a possible real per-dialer source: it
  // has a real duration_seconds column, but NO talk_seconds column at all,
  // and NO rep/dialer identity column — only account_id (the org's Twilio
  // account, not a person) and contact_id/legacy_lead_id (who was called,
  // not who called them). legacy_call_id, the only field that could bridge
  // to calls.setter_id, is never written by the Twilio webhook
  // (src/routes/api/public/twilio.$event.ts). There is no reliable way to
  // attribute a crm_call_sessions row to a specific dialer today — rather
  // than misattribute Closer data or guess from an unlinked table, both
  // metrics are honestly unavailable until a real per-dialer call-duration
  // source exists.
  const dialerCallDurationUnavailableReason =
    "Not available — calls.duration_seconds/talk_seconds are only ever logged by the Closer's manual call dialog (no per-dialer source exists), and crm_call_sessions (the real Twilio-backed table) has no rep/dialer identity column to attribute a session to a specific dialer.";

  // Callback attribution workflow (spec section 4) — real operational_work_items
  // rows, not simulated. Requested/Due Today/Completed Today are computed from
  // actual logged callbacks; empty until a dialer logs the first one.
  type CallbackRow = {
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
  // Dev bypass has no real Supabase session, so the real query/mutations
  // below would come back RLS-empty / fail outright — same reasoning as the
  // lead search above. This is a genuine read+write workflow (log a
  // callback, see it in the list, complete it), not a passive KPI tile, so
  // it gets a real local-state mock store under dev bypass rather than
  // silently looking broken, matching the pattern _authenticated.permissions.tsx
  // already uses (mockPerms) for the same reason.
  const [devBypassCallbacks, setDevBypassCallbacks] = useState<CallbackRow[]>([]);
  const { data: realCallbacks } = useQuery({
    queryKey: ["dialer-callbacks", orgId, range.from, range.to],
    enabled: isDialer && !!orgId && !devBypass,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("operational_work_items")
        .select(
          "id, entity_id, state, owner_id, due_at, next_action, created_at, updated_at, payload",
        )
        .eq("org_id", orgId!)
        .eq("entity_type", "dialer_callback")
        .gte("created_at", `${range.from}T00:00:00`)
        .lte("created_at", `${range.to}T23:59:59`)
        .order("due_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as CallbackRow[];
    },
  });
  const callbacks = useMemo(
    () => (devBypass ? devBypassCallbacks : (realCallbacks ?? [])),
    [devBypass, devBypassCallbacks, realCallbacks],
  );
  const todayStr = new Date().toISOString().slice(0, 10);
  const callbackFunnel = useMemo(
    () => ({
      requested: callbacks.length,
      dueToday: callbacks.filter((c) => c.due_at?.slice(0, 10) === todayStr).length,
      completedToday: callbacks.filter(
        (c) => c.state === "completed" && c.updated_at.slice(0, 10) === todayStr,
      ).length,
    }),
    [callbacks, todayStr],
  );
  // Persisted hot-lead alerts (spec section 4: "Create an InsightOS
  // notification"). A row here IS the InsightOS-side notification — durable,
  // queryable, visible to the whole team — independent of whether Discord
  // delivery is configured. Delivery itself stays honestly "unavailable"
  // until a real Discord webhook secret is connected (never fabricated).
  const { data: loggedAlertKeys = new Set<string>() } = useQuery({
    queryKey: ["sla-breach-keys", orgId],
    enabled: isDialer && !!orgId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("sla_breach_records")
        .select("notification_key")
        .eq("org_id", orgId!)
        .limit(1000);
      if (error) throw error;
      return new Set((data ?? []).map((r: { notification_key: string }) => r.notification_key));
    },
  });
  const logAlert = useMutation({
    mutationFn: async (item: SpeedToLeadQueueItem) => {
      if (!item.notificationKey) throw new Error("No stable key for this lead yet");
      await (supabase as any).from("sla_breach_records").upsert(
        {
          org_id: orgId!,
          lead_id: item.leadId,
          owner_id: item.ownerId,
          notification_key: item.notificationKey,
          threshold_minutes: item.thresholdMinutes,
          breached_at: new Date().toISOString(),
          status: "open",
        },
        { onConflict: "org_id,notification_key", ignoreDuplicates: true },
      );
      const { error } = await (supabase as any).from("notification_attempts").upsert(
        {
          org_id: orgId!,
          idempotency_key: item.notificationKey,
          event: "speed_to_lead.breached",
          recipient: item.ownerId,
          channel: "discord",
          provider: "discord-webhook",
          status: "unavailable",
          payload: { leadId: item.leadId, source: item.source, status: item.status },
        },
        { onConflict: "org_id,idempotency_key", ignoreDuplicates: true },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("InsightOS alert logged — Discord delivery unavailable (no webhook connected)");
      qc.invalidateQueries({ queryKey: ["sla-breach-keys", orgId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const { data: speedEvents = [] } = useQuery({
    queryKey: ["speed-to-lead", role, orgId, range.from, range.to, devBypass],
    // Mock Data ON must not leave this read-only instrument showing real
    // lead_response_events next to the page's own demo-gated KPIs (item 14)
    // — dev-mock-data.ts fixtures (mockLeadResponseEvents) are documented
    // dev-bypass-only, so demo mode shows the honest "unavailable" fallback
    // below instead of reusing them.
    // Remediation (metric-dictionary audit, SALE-0308–0313): this query was
    // previously gated `isDialer &&` — a role-gate bug, not a data gap. The
    // exact same lead_response_events query correctly powers Inbound
    // Dialer's "Inbound Lead Sources" section AND DM Setter's "DM Source
    // Mix" section below (same groupBySourcePlatform(speedEvents, ...) call,
    // switched only by label) — DM Setter's six Source Mix metrics were
    // always empty for no reason beyond this gate never letting the query run.
    enabled: !!orgId && !demoMode,
    queryFn: async () => {
      // devBypass never has a real Supabase session, so the RLS-scoped query
      // below comes back empty — same reasoning as every other devBypass
      // branch in this app. A small real-shaped fixture here is what lets
      // the Priority 5 attribution-source branching actually be exercised
      // in this sandbox, not just unit-tested.
      if (devBypass) return mockLeadResponseEvents();
      const { data, error } = await (supabase as any)
        .from("lead_response_events")
        .select(
          "lead_id,lead_created_at,lead_assigned_at,first_attempt_at,first_connection_at,rep_id,source_platform,lead_source,campaign,connected,qualified,set,booked_call,showed,closed,content_id,call_id,client_id,payment_id,event_at,event_type,webinar_id",
        )
        .eq("org_id", orgId!)
        .gte("lead_created_at", `${range.from}T00:00:00`)
        .lte("lead_created_at", `${range.to}T23:59:59`)
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });
  // Speed-to-Lead campaign filter options — distinct real campaign values
  // present in the fetched events themselves (there is no separate campaign
  // table), null/empty ignored rather than shown as a fake "Unknown" option.
  const speedCampaignOptions = useMemo(() => {
    const set = new Set<string>();
    for (const event of speedEvents as any[]) {
      const campaign = String(event.campaign ?? "").trim();
      if (campaign) set.add(campaign);
    }
    return [...set].sort();
  }, [speedEvents]);
  // Real per-lead webinar attribution (lead_response_events.webinar_id) —
  // the only granular-enough instrument on this page to honestly support
  // per-webinar filtering; the main rep-activity table is a daily aggregate
  // with no per-lead/webinar link (see the inline note near the filter row).
  const webinarFilteredSpeedEvents = useMemo(
    () =>
      speedEvents.filter((event: any) =>
        matchesWebinarFilter(webinarFilter, event.webinar_id ?? null, webinarsById),
      ),
    [speedEvents, webinarFilter, webinarsById],
  );
  const speedSummary = useMemo(() => {
    const weekday = speedWeekday === "all" ? undefined : Number(speedWeekday);
    const [hourStart, hourEnd] =
      speedTimeWindow === "all" ? [undefined, undefined] : speedTimeWindow.split("-").map(Number);
    const filtered = filterSpeedEvents(
      webinarFilteredSpeedEvents.map((event: any) => ({
        leadId: event.lead_id,
        leadCreatedAt: event.lead_created_at,
        leadAssignedAt: event.lead_assigned_at,
        firstAttemptAt: event.first_attempt_at,
        firstConnectionAt: event.first_connection_at,
        repId: event.rep_id,
        sourcePlatform: normalizeSocialPlatform(event.lead_source, event.source_platform),
        leadSource: event.lead_source,
        campaign: event.campaign,
        connected: event.connected,
        qualified: event.qualified,
        set: event.set,
        bookedCall: event.booked_call,
        showed: event.showed,
        close: event.closed,
      })),
      {
        // The webinar restriction is already applied above via
        // webinarFilteredSpeedEvents — don't also pass "__webinar__" through
        // as a literal platform name here, which would zero everything out.
        sourcePlatform:
          platformFilter === "all" || platformFilter === "__webinar__" ? undefined : platformFilter,
        leadSource: sourceFilter === "all" ? undefined : sourceFilter,
        repId: speedRep === "all" ? undefined : speedRep,
        campaign: speedCampaign === "all" ? undefined : speedCampaign,
        weekday,
        hourStart,
        hourEnd,
      },
    );
    const summary = speedDistribution(filtered);
    return {
      ...summary,
      comparison: compareSpeedBuckets(
        filtered.map((event: any) => ({
          minutesToAttempt: calculateSpeedToLead(event).minutesToAttempt,
          connected: event.connected,
          qualified: event.qualified,
          set: event.set,
          bookedCall: event.bookedCall,
          showed: event.showed,
          close: event.close,
        })),
      ),
      // Row-level rows behind the summary numbers above (item 2 — the
      // Within/Outside SLA tile drilldown needs the actual affected leads,
      // not just the aggregate counts speedDistribution() returns).
      rows: filtered.map((event: any) => ({
        leadId: event.leadId,
        repId: event.repId,
        sourcePlatform: event.sourcePlatform,
        leadSource: event.leadSource,
        leadCreatedAt: event.leadCreatedAt,
        minutesToAttempt: calculateSpeedToLead(event).minutesToAttempt,
      })),
    };
  }, [
    webinarFilteredSpeedEvents,
    platformFilter,
    sourceFilter,
    speedRep,
    speedCampaign,
    speedWeekday,
    speedTimeWindow,
  ]);
  const operationalSpeedQueue = useMemo(
    () =>
      buildSpeedToLeadQueue(
        webinarFilteredSpeedEvents.map((event: any) => ({
          leadId: event.lead_id,
          leadCreatedAt: event.lead_created_at,
          leadAssignedAt: event.lead_assigned_at,
          firstAttemptAt: event.first_attempt_at,
          firstConnectionAt: event.first_connection_at,
          repId: event.rep_id,
          sourcePlatform: event.source_platform,
          leadSource: event.lead_source,
          campaign: event.campaign,
        })),
        new Date(),
        [],
        { connectorAvailable: false },
      ),
    [webinarFilteredSpeedEvents],
  );
  const rows = (allRows ?? []).filter((r) => {
    const matchesMember = member === ALL_MEMBERS || r.team_member_name === member;
    const source = String((r as Record<string, unknown>).lead_source ?? "").trim();
    const explicitPlatform =
      String((r as Record<string, unknown>).source_platform ?? "").trim() || null;
    // Webinar is a nested branch of Platform, not a separate filter — but
    // this table is a per-rep-per-day aggregate with no real per-lead
    // webinar link, so selecting it can't genuinely restrict these rows
    // (see the inline note near the filter row); it stays a no-op here
    // rather than fabricating a match.
    const matchesPlatform =
      platformFilter === "__webinar__"
        ? true
        : platformMatches(
            source,
            platformFilter as (typeof SOCIAL_PLATFORMS)[number] | "all",
            explicitPlatform,
          );
    const matchesSource = sourceFilter === "all" || source === sourceFilter;
    return matchesMember && matchesPlatform && matchesSource;
  });
  const {
    page,
    setPage,
    pageCount,
    paged: pagedRows,
    total: totalRows,
    pageSize,
  } = usePagination(rows ?? [], 25);

  const sum = (k: string) =>
    (rows ?? []).reduce((s, r) => s + (Number((r as Record<string, unknown>)[k] ?? 0) || 0), 0);
  const observed = (k: string) =>
    (rows ?? []).some((r) => Object.prototype.hasOwnProperty.call(r, k));
  const optionalMetric = (k: string) => (observed(k) ? sum(k) : null);
  const inboundDms = optionalMetric("inbound_dms_sent");
  const outboundDms = optionalMetric("outbound_dms_sent");
  const replies = optionalMetric("replies");
  const followupsSent = optionalMetric("followups_sent");
  const linksClicked = optionalMetric("links_clicked");
  const postBookingVisits = optionalMetric("post_booking_page_visits");
  const preCallWatches = optionalMetric("pre_call_video_watches");
  const dials = sum("dials");
  const conns = sum("connections");
  const contacted = sum("leads_contacted");
  const linksSent = sum("links_sent");
  const qualified = sum("qualified_convos");
  const sets = sum("sets");
  const onCalendar = sum("calls_on_calendar");
  const showed = sum("live_calls");
  const closes = sum("closes");
  const downsells = sum("downsells");

  // Prior equivalent period — real deltas and trend sparklines on every tile (Part 2),
  // not the hardcoded decorative arrays this app shipped elsewhere with the visual redesign.
  const prevRange = useMemo(() => priorPeriod(range.from, range.to), [range.from, range.to]);
  const { data: prevAllRows } = useQuery({
    queryKey: ["activity-prev", role, orgId, prevRange.from, prevRange.to, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (demoMode) return demoSetterActivityRows(role, prevRange.from, prevRange.to);
      const { data, error } = await supabase
        .from("setter_activity")
        .select("*")
        .eq("org_id", orgId!)
        .eq("role", role)
        .gte("activity_date", prevRange.from)
        .lte("activity_date", prevRange.to)
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const prevRows = (prevAllRows ?? []).filter((r) => {
    const matchesMember = member === ALL_MEMBERS || r.team_member_name === member;
    const source = String((r as Record<string, unknown>).lead_source ?? "").trim();
    const explicitPlatform =
      String((r as Record<string, unknown>).source_platform ?? "").trim() || null;
    const matchesPlatform =
      platformFilter === "__webinar__"
        ? true
        : platformMatches(
            source,
            platformFilter as (typeof SOCIAL_PLATFORMS)[number] | "all",
            explicitPlatform,
          );
    const matchesSource = sourceFilter === "all" || source === sourceFilter;
    return matchesMember && matchesPlatform && matchesSource;
  });
  const prevSum = (k: string) =>
    (prevRows ?? []).reduce((s, r) => s + (Number((r as Record<string, unknown>)[k] ?? 0) || 0), 0);
  const prevDials = prevSum("dials");
  const prevConns = prevSum("connections");
  const prevContacted = prevSum("leads_contacted");
  const prevLinksSent = prevSum("links_sent");
  const prevQualified = prevSum("qualified_convos");
  const prevSets = prevSum("sets");
  const prevOnCalendar = prevSum("calls_on_calendar");
  const prevShowed = prevSum("live_calls");
  const prevCloses = prevSum("closes");
  const prevDownsells = prevSum("downsells");
  // Same optional-column gate as inboundDms/outboundDms/replies above,
  // applied to the prior period for the Reply Performance deltas below.
  const prevOptionalMetric = (k: string) => (observed(k) ? prevSum(k) : null);
  const prevReplies = prevOptionalMetric("replies");
  const prevOutboundDms = prevOptionalMetric("outbound_dms_sent");

  // Remediation (metric-dictionary audit): cash_collected_cents/
  // total_revenue_cents store whatever amount was typed in, tagged with a
  // real original_currency but never converted (20260912090000_eod_original_
  // currency.sql) — summing raw cents across rows logged in different
  // currencies previously treated e.g. 500 CAD as 500 USD. Normalize to USD
  // cents (reusing the same historical-FX infrastructure the payments table
  // already uses) BEFORE summing for both the current and prior period, and
  // surface an honest "incomplete" signal rather than guessing when a rate
  // isn't resolvable for some rows.
  const getFxFn = useServerFn(getHistoricalFxRatesFn);
  const fxPairs = useMemo(() => {
    const currRows = rows ?? [];
    const prRows = prevRows ?? [];
    const dedupe = new Map<string, { currency: string; date: string }>();
    for (const p of [
      ...collectFxPairs(
        currRows,
        (r) => r.original_currency,
        (r) => r.activity_date,
      ),
      ...collectFxPairs(
        prRows,
        (r) => r.original_currency,
        (r) => r.activity_date,
      ),
    ]) {
      dedupe.set(`${p.currency}|${p.date}`, p);
    }
    return Array.from(dedupe.values());
  }, [rows, prevRows]);
  const { data: fxRatesResult } = useQuery({
    queryKey: ["activity-historical-fx", fxPairs.map((p) => `${p.currency}|${p.date}`).join(",")],
    enabled: fxPairs.length > 0,
    staleTime: 1000 * 60 * 60,
    queryFn: () => getFxFn({ data: { pairs: fxPairs } }),
  });
  const fxRates = fxRatesResult?.rates ?? {};
  const cashSum = useMemo(
    () =>
      sumNormalizedCents(
        rows ?? [],
        (r) => r.cash_collected_cents,
        (r) => r.original_currency,
        (r) => r.activity_date,
        fxRates,
      ),
    [rows, fxRates],
  );
  const revSum = useMemo(
    () =>
      sumNormalizedCents(
        rows ?? [],
        (r) => r.total_revenue_cents,
        (r) => r.original_currency,
        (r) => r.activity_date,
        fxRates,
      ),
    [rows, fxRates],
  );
  const prevCashSum = useMemo(
    () =>
      sumNormalizedCents(
        prevRows ?? [],
        (r) => r.cash_collected_cents,
        (r) => r.original_currency,
        (r) => r.activity_date,
        fxRates,
      ),
    [prevRows, fxRates],
  );
  const prevRevSum = useMemo(
    () =>
      sumNormalizedCents(
        prevRows ?? [],
        (r) => r.total_revenue_cents,
        (r) => r.original_currency,
        (r) => r.activity_date,
        fxRates,
      ),
    [prevRows, fxRates],
  );
  const cashCents = cashSum.usdCents;
  // Their own rate (Settings → Commissions) when one rep is picked, else the
  // role's. Same rules as Home's "Your numbers" (src/lib/commissions.ts).
  const repKind = isDialer ? "dialer" : "setter";
  const soleIdFor = (name: string) => {
    const ids = setterIdsByName.get(name) ?? [];
    return ids.length === 1 ? ids[0] : null;
  };
  // "All": each rep's EOD cash at their own rate, added up. A rep with no
  // rate of their own uses the role's.
  const teamPay = useMemo(() => {
    if (member !== ALL_MEMBERS) return null;
    const byName = new Map<string, NonNullable<typeof rows>>();
    for (const r of rows ?? []) {
      const list = byName.get(r.team_member_name) ?? [];
      list.push(r);
      byName.set(r.team_member_name, list);
    }
    return teamPayout(
      [...byName].map(([name, list]) => ({
        memberId: soleIdFor(name),
        cashCents: sumNormalizedCents(
          list,
          (r) => r.cash_collected_cents,
          (r) => r.original_currency,
          (r) => r.activity_date,
          fxRates,
        ).usdCents,
        selfSetCashCents: 0,
      })),
      repKind,
      commissions,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member, rows, fxRates, commissions, setterIdsByName, repKind]);
  const onePay =
    member === ALL_MEMBERS
      ? null
      : payoutFor({ kind: repKind, memberId: soleIdFor(member), rates: commissions, cashCents });
  const hasOwnRates = Object.keys(commissions.byMember ?? {}).length > 0;
  const payout =
    member !== ALL_MEMBERS
      ? onePay && { pct: onePay.pct as number | undefined, totalCents: onePay.totalCents }
      : teamPay && {
          // Reps with their own rates make one % meaningless for the team.
          pct: hasOwnRates ? undefined : (roleRatePct ?? undefined),
          totalCents: teamPay.totalCents,
        };
  const payoutPct = onePay?.pct ?? roleRatePct;
  const revCents = revSum.usdCents;
  const prevCashCents = prevCashSum.usdCents;
  const prevRevCents = prevRevSum.usdCents;
  const cashIncomplete = !cashSum.isComplete;
  const revIncomplete = !revSum.isComplete;

  const daySeries = useMemo(
    () =>
      dailySeries(rows ?? [], range.from, range.to, (r) => r.activity_date, {
        dials: (r) => r.dials ?? 0,
        connections: (r) => r.connections ?? 0,
        leads_contacted: (r) => r.leads_contacted ?? 0,
        links_sent: (r) => r.links_sent ?? 0,
        qualified_convos: (r) => r.qualified_convos ?? 0,
        sets: (r) => r.sets ?? 0,
        calls_on_calendar: (r) => r.calls_on_calendar ?? 0,
        live_calls: (r) => r.live_calls ?? 0,
        closes: (r) => r.closes ?? 0,
        downsells: (r) => r.downsells ?? 0,
        cash_collected_cents: (r) => r.cash_collected_cents ?? 0,
        total_revenue_cents: (r) => r.total_revenue_cents ?? 0,
      }),
    [rows, range.from, range.to],
  );

  const { data: faqVideosRaw } = useQuery({
    queryKey: ["faq-videos-lite", orgId],
    enabled: !!orgId,
    queryFn: async () => {
      const { data } = await supabase
        .from("faq_videos")
        .select("id, title, mechanism")
        .eq("org_id", orgId!)
        .eq("active", true);
      return data ?? [];
    },
  });
  const faqVideos: FaqVideoLite[] = (faqVideosRaw ?? []).map((f) => ({
    id: f.id,
    title: f.title,
    mechanism: (f.mechanism as MechanismKey | null) ?? null,
  }));

  const parseObjections = (raw: string | null | undefined) =>
    raw
      ? String(raw)
          .split(/[,;\n|]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      : [];

  // Objection frequency aggregation across all rows in range (uses unfiltered
  // allRows so the chart reflects org-wide patterns). Resolved-rate isn't
  // tracked here — setter_activity is a daily rollup, not a per-call log — so
  // that field stays omitted rather than faked. Mechanism is keyword-inferred
  // (content-mechanisms.ts scoreText/pickTop), always labeled "(inferred)".
  const rawObjectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of allRows ?? []) {
      for (const p of parseObjections(r.objections)) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([key, total]) => ({ key, total }));
  }, [allRows]);
  const rawPrevObjectionCounts = useMemo(() => {
    const prevCounts = new Map<string, number>();
    for (const r of prevAllRows ?? []) {
      for (const p of parseObjections(r.objections)) {
        prevCounts.set(p, (prevCounts.get(p) ?? 0) + 1);
      }
    }
    return prevCounts;
  }, [prevAllRows]);

  // AI clustering (Part 2, item 4) — same pattern as the Closer dashboard:
  // groups raw exact-string buckets ("price," "too expensive," "can't afford
  // it") into canonical objections via Claude, falling back to
  // today's exact-string bucketing whenever clustering hasn't resolved or the
  // AI gateway isn't configured (applyObjectionClusters returns raw 1:1 on null).
  const clusterObjections = useServerFn(clusterObjectionsFn);
  const distinctObjectionTexts = useMemo(
    () =>
      rawObjectionCounts
        .map((r) => r.key)
        .sort()
        .join("|"),
    [rawObjectionCounts],
  );
  const { data: objectionClusterData } = useQuery({
    queryKey: ["objection-clusters", role, orgId, distinctObjectionTexts],
    enabled: !!orgId && rawObjectionCounts.length > 0,
    queryFn: () =>
      clusterObjections({
        data: { rawCounts: rawObjectionCounts.map((r) => ({ text: r.key, count: r.total })) },
      }),
  });

  const objectionEntries = useMemo<ObjectionEntry[]>(() => {
    const grouped = applyObjectionClusters(
      rawObjectionCounts,
      rawPrevObjectionCounts,
      objectionClusterData?.clusters,
    );
    return grouped
      .map((g) => ({
        key: g.key,
        label: g.label.length > 24 ? g.label.slice(0, 24) + "…" : g.label,
        count: g.total,
        prevCount: g.prevTotal,
        mechanism: pickTop(scoreText(g.label)),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }, [rawObjectionCounts, rawPrevObjectionCounts, objectionClusterData]);

  // Per-setter momentum: avg sets in last 7 days vs personal best 7-day window in the visible range
  const momentum = useMemo(() => {
    const byName = new Map<string, { date: string; sets: number }[]>();
    for (const r of allRows ?? []) {
      const arr = byName.get(r.team_member_name) ?? [];
      arr.push({ date: r.activity_date, sets: r.sets ?? 0 });
      byName.set(r.team_member_name, arr);
    }
    const today = new Date(range.to);
    const cutoff = new Date(today.getTime() - 6 * 86400e3).toISOString().slice(0, 10);
    return Array.from(byName.entries())
      .map(([name, entries]) => {
        const recent = entries.filter((e) => e.date >= cutoff);
        const recentAvg = recent.length
          ? recent.reduce((s, e) => s + e.sets, 0) / recent.length
          : 0;
        // personal best: max single-day in the range (proxy for "best")
        const best = entries.reduce((m, e) => Math.max(m, e.sets), 0);
        const score = best > 0 ? Math.round((recentAvg / best) * 100) : 0;
        return { name, recentAvg: +recentAvg.toFixed(1), best, score };
      })
      .sort((a, b) => b.score - a.score);
  }, [allRows, range.to]);

  // Setter scorecard radar — normalized 0-100 across key metrics
  const scorecard = useMemo(() => {
    const byName = new Map<
      string,
      { sets: number; live: number; oncal: number; closes: number; qual: number; reach: number }
    >();
    for (const r of allRows ?? []) {
      const x = byName.get(r.team_member_name) ?? {
        sets: 0,
        live: 0,
        oncal: 0,
        closes: 0,
        qual: 0,
        reach: 0,
      };
      x.sets += r.sets ?? 0;
      x.live += r.live_calls ?? 0;
      x.oncal += r.calls_on_calendar ?? 0;
      x.closes += r.closes ?? 0;
      x.qual += r.qualified_convos ?? 0;
      x.reach += (r.leads_contacted ?? 0) + (r.connections ?? 0);
      byName.set(r.team_member_name, x);
    }
    const people = Array.from(byName.entries()).map(([name, x]) => ({
      name,
      Sets: x.sets,
      // Null, not 0, when the rate has no denominator. On a radar a 0 plots at
      // the centre, which reads as "worst performer on this axis" — a rep who
      // had no calls on the calendar hasn't performed worst at showing, they
      // have no show rate at all. Recharts leaves the vertex out instead.
      ShowRate: x.oncal ? (x.live / x.oncal) * 100 : null,
      CloseRate: x.live ? (x.closes / x.live) * 100 : null,
      QualRate: x.reach ? (x.qual / x.reach) * 100 : null,
    }));
    const maxSets = Math.max(1, ...people.map((p) => p.Sets));
    // Build per-axis dataset for recharts radar
    const axes = ["Sets", "ShowRate", "CloseRate", "QualRate"] as const;
    return axes.map((axis) => {
      const row: Record<string, number | string | null> = { axis };
      for (const p of people) {
        if (axis === "Sets") {
          row[p.name] = Math.round((p.Sets / maxSets) * 100);
          continue;
        }
        const value = p[axis];
        // Guard explicitly: Math.round(null) is 0, which would silently
        // reintroduce the centre-plot this change exists to remove.
        row[p.name] = value === null ? null : Math.round(value);
      }
      return row;
    });
  }, [allRows]);
  const scorecardNames = useMemo(() => {
    const names = new Set<string>();
    for (const r of allRows ?? []) names.add(r.team_member_name);
    return Array.from(names);
  }, [allRows]);
  const radarColors = [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-5)",
    "var(--chart-4)",
  ];

  // Leaderboard — ranked by what this role is actually paid on, not cash (setters/
  // dialers earn a flat % of collected cash regardless of who closes it). Dialer
  // ranks by connects + sets (pickup rate is its unique differentiator); Setter
  // ranks by qualified convos + sets (qual rate + share of total sets differentiate).
  // Org-wide (ignores the member filter), matching this file's own objections/
  // momentum/scorecard convention of deriving cross-rep comparisons from allRows.
  const leaderboard = useMemo(() => {
    const byName = new Map<
      string,
      { sets: number; qualified: number; contacted: number; connections: number; dials: number }
    >();
    for (const r of allRows ?? []) {
      const x = byName.get(r.team_member_name) ?? {
        sets: 0,
        qualified: 0,
        contacted: 0,
        connections: 0,
        dials: 0,
      };
      x.sets += r.sets ?? 0;
      x.qualified += r.qualified_convos ?? 0;
      x.contacted += r.leads_contacted ?? 0;
      x.connections += r.connections ?? 0;
      x.dials += r.dials ?? 0;
      byName.set(r.team_member_name, x);
    }
    const totalSets = Array.from(byName.values()).reduce((s, x) => s + x.sets, 0);
    return Array.from(byName.entries())
      .map(([name, x]) => ({
        name,
        sets: x.sets,
        qualRate: x.contacted ? (x.qualified / x.contacted) * 100 : 0,
        pickupRate: x.dials ? (x.connections / x.dials) * 100 : 0,
        connections: x.connections,
        shareOfSets: totalSets ? (x.sets / totalSets) * 100 : 0,
        rankScore: isDialer ? x.connections + x.sets : x.qualified + x.sets,
      }))
      .sort((a, b) => b.rankScore - a.rankScore);
  }, [allRows, isDialer]);

  // Leaderboard's own independently-ranged query (Part C3) — separate from the
  // page-range `allRows` query above so overriding the leaderboard's date
  // range never touches the rest of the page.
  const { data: lbRows } = useQuery({
    queryKey: ["activity-lb", role, orgId, lbRange.from, lbRange.to],
    // Same demo-mode isolation as every other query on this page (item 14)
    // — no real setter_activity rows surfaced while Mock Data is on.
    enabled: !!orgId && !demoMode,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("setter_activity")
        .select(
          "team_member_name, sets, qualified_convos, leads_contacted, connections, dials, closes, live_calls, calls_on_calendar, links_sent, cash_collected_cents",
        )
        .eq("org_id", orgId!)
        .eq("role", role)
        .gte("activity_date", lbRange.from)
        .lte("activity_date", lbRange.to)
        .limit(1000);
      if (error) throw error;
      return data;
    },
  });

  const lbPeople = useMemo<ActivityLbPerson[]>(() => {
    const byName = new Map<
      string,
      {
        sets: number;
        qualified: number;
        contacted: number;
        connections: number;
        dials: number;
        closes: number;
        live: number;
        oncal: number;
        linksSent: number;
        cash: number;
      }
    >();
    for (const r of lbRows ?? []) {
      const x = byName.get(r.team_member_name) ?? {
        sets: 0,
        qualified: 0,
        contacted: 0,
        connections: 0,
        dials: 0,
        closes: 0,
        live: 0,
        oncal: 0,
        linksSent: 0,
        cash: 0,
      };
      x.sets += r.sets ?? 0;
      x.qualified += r.qualified_convos ?? 0;
      x.contacted += r.leads_contacted ?? 0;
      x.connections += r.connections ?? 0;
      x.dials += r.dials ?? 0;
      x.closes += r.closes ?? 0;
      x.live += r.live_calls ?? 0;
      x.oncal += r.calls_on_calendar ?? 0;
      x.linksSent += r.links_sent ?? 0;
      x.cash += r.cash_collected_cents ?? 0;
      byName.set(r.team_member_name, x);
    }
    return Array.from(byName.entries()).map(([name, x]) => ({
      name,
      cash: x.cash,
      sets: x.sets,
      qualified: x.qualified,
      closes: x.closes,
      // A rep with no calls on the calendar has no show rate; one with no
      // dials has no pick-up rate. Rendering 0% claims they showed nobody and
      // reached nobody, rather than that there was nothing to measure.
      showRate: x.oncal ? (x.live / x.oncal) * 100 : null,
      closeRate: x.live ? (x.closes / x.live) * 100 : null,
      linksSent: x.linksSent,
      contacted: x.contacted,
      connections: x.connections,
      dials: x.dials,
      pickupRate: x.dials ? (x.connections / x.dials) * 100 : null,
    }));
  }, [lbRows]);

  // Activity heatmap — DM Setter tracks leads_contacted (the per-day "DMs sent"
  // volume field); Inbound Dialer tracks dials. Same weekday-grid pattern as Closer.
  // Confirmed real bug (Sales Tracking Part 2): both labels AND per-cell data
  // previously iterated unfiltered `allRows` — selecting a member did nothing
  // to this instrument at all, unlike every other filtered piece on this
  // page. Switched to the member-filtered `rows` for both (a no-op when
  // `member === ALL_MEMBERS`, since `rows` then equals `allRows`).
  const activityHeatmap = useMemo(() => {
    const namesInFilteredRows = new Set(
      (rows ?? []).map((r) => r.team_member_name).filter((n): n is string => !!n),
    );
    const names = leaderboard
      .map((p) => p.name)
      .filter((n) => namesInFilteredRows.has(n))
      .slice(0, 6);
    const cols = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const field = isDialer ? "dials" : "leads_contacted";
    const data = names.map((name) => {
      const row = new Array(7).fill(0);
      for (const r of rows ?? []) {
        if (r.team_member_name !== name || !r.activity_date) continue;
        const day = (new Date(`${r.activity_date}T12:00:00`).getDay() + 6) % 7; // Mon=0..Sun=6
        row[day] += Number((r as Record<string, unknown>)[field] ?? 0);
      }
      return row;
    });
    return { rows: names, cols, data };
  }, [rows, leaderboard, isDialer]);

  const create = useMutation({
    mutationFn: async (f: FormData) => {
      const payload = {
        org_id: orgId!,
        role,
        team_member_name: String(f.get("team_member_name") || ""),
        activity_date: String(f.get("activity_date") || new Date().toISOString().slice(0, 10)),
        rate_today: f.get("rate_today") ? Number(f.get("rate_today")) : null,
        objections: String(f.get("objections") || "") || null,
        notes: String(f.get("notes") || "") || null,
        lead_source: String(f.get("lead_source") || "") || null,
        leads_contacted: NUM(f.get("leads_contacted")),
        links_sent: NUM(f.get("links_sent")),
        qualified_convos: NUM(f.get("qualified_convos")),
        sets: NUM(f.get("sets")),
        calls_on_calendar: NUM(f.get("calls_on_calendar")),
        live_calls: NUM(f.get("live_calls")),
        closes: NUM(f.get("closes")),
        downsells: NUM(f.get("downsells")),
        cash_collected_cents: Math.round(NUM(f.get("cash_collected")) * 100),
        total_revenue_cents: Math.round(NUM(f.get("total_revenue")) * 100),
        dials: NUM(f.get("dials")),
        connections: NUM(f.get("connections")),
        // DM-setter-only metrics (spec section 3) — left unset (not zeroed) on
        // dialer rows so `observed()` in the dashboard can tell "never asked"
        // apart from "asked, logged zero".
        ...(isDialer
          ? {}
          : {
              inbound_dms_sent: NUM(f.get("inbound_dms_sent")),
              outbound_dms_sent: NUM(f.get("outbound_dms_sent")),
              replies: NUM(f.get("replies")),
              followups_sent: NUM(f.get("followups_sent")),
              links_clicked: NUM(f.get("links_clicked")),
              post_booking_page_visits: NUM(f.get("post_booking_page_visits")),
              pre_call_video_watches: NUM(f.get("pre_call_video_watches")),
            }),
      };
      if (!payload.team_member_name) throw new Error("Team member name required");
      const { error } = await supabase.from("setter_activity").insert(payload);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Activity logged");
      qc.invalidateQueries({ queryKey: ["activity", role] });
      setOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const activeReps = scorecardNames.length;
  const fmtN0 = (n: number) => Math.round(n).toLocaleString();

  // Composed instruments, not atomized tiles. Every rate ("show rate",
  // "close rate", "pickup rate"...) is the conv% between two adjacent
  // funnel stages, not a separate box. Click a stage or Cash Collected
  // to see what produced it, what's capping it, and what's working.
  //
  // Hoisted out of the JSX tree (was an inline `{(() => {...})()}`) so its
  // "top" output (Key Metrics + DM Assets/Downsells + funnel/rate) can render
  // at the top of the page while "secondary" (drilldown panel) stays
  // trailing, per the IA reorg — same computation, split render positions.
  const metricsBlocks = (() => {
    const reachStages: FunnelStage[] = isDialer
      ? [
          { key: "inbound_leads", label: "Inbound Leads", value: dials, spectrum: "cold" },
          { key: "connections", label: "Connections", value: conns, spectrum: "cold" },
          { key: "qualified", label: "Qualified Convos", value: qualified, spectrum: "mid" },
          { key: "sets", label: "Sets", value: sets, spectrum: "mid" },
        ]
      : [
          {
            key: "inbound_leads",
            label: "Inbound Leads",
            value: contacted,
            spectrum: "cold",
          },
          { key: "qualified", label: "Qualified Convos", value: qualified, spectrum: "mid" },
          { key: "sets", label: "Sets", value: sets, spectrum: "mid" },
        ];
    const prevReachStages: FunnelStage[] = isDialer
      ? [
          {
            key: "inbound_leads",
            label: "Inbound Leads",
            value: prevDials,
            spectrum: "cold",
          },
          {
            key: "connections",
            label: "Connections",
            value: prevConns,
            spectrum: "cold",
          },
          {
            key: "qualified",
            label: "Qualified Convos",
            value: prevQualified,
            spectrum: "mid",
          },
          { key: "sets", label: "Sets", value: prevSets, spectrum: "mid" },
        ]
      : [
          {
            key: "inbound_leads",
            label: "Inbound Leads",
            value: prevContacted,
            spectrum: "cold",
          },
          {
            key: "qualified",
            label: "Qualified Convos",
            value: prevQualified,
            spectrum: "mid",
          },
          { key: "sets", label: "Sets", value: prevSets, spectrum: "mid" },
        ];
    const reachFields = isDialer
      ? ["dials", "connections", "qualified_convos", "sets"]
      : ["leads_contacted", "qualified_convos", "sets"];

    const closeStages: FunnelStage[] = [
      { key: "oncal", label: "Calls on Calendar", value: onCalendar, spectrum: "mid" },
      { key: "showed", label: "Showed", value: showed, spectrum: "mid" },
      { key: "closes", label: "Closes", value: closes, spectrum: "hot" },
    ];
    const prevCloseStages: FunnelStage[] = [
      { key: "oncal", label: "Calls on Calendar", value: prevOnCalendar, spectrum: "mid" },
      { key: "showed", label: "Showed", value: prevShowed, spectrum: "mid" },
      { key: "closes", label: "Closes", value: prevCloses, spectrum: "hot" },
    ];
    const closeFields = ["calls_on_calendar", "live_calls", "closes"];

    const avgCashPerClose = closes ? cashCents / closes : 0;
    const prevAvgCashPerClose = prevCloses ? prevCashCents / prevCloses : 0;

    type ActivityRow = Record<string, unknown>;
    const activityRowsBy = (field: string): ActivityRow[] =>
      [...((rows ?? []) as unknown as ActivityRow[])]
        .sort((a, b) => Number(b[field] ?? 0) - Number(a[field] ?? 0))
        .slice(0, 50);
    const activityColumns = (
      field: string,
      label: string,
      fmt?: (v: number) => string,
    ): DetailColumn<ActivityRow>[] => [
      { key: "name", label: "Rep", render: (r) => String(r.team_member_name ?? "—") },
      { key: "date", label: "Date", render: (r) => String(r.activity_date ?? "—") },
      { key: "source", label: "Source", render: (r) => String(r.lead_source ?? "—") },
      {
        key: "canonicalPath",
        label: "Canonical path",
        render: (r) => {
          const evidence = evaluateAttributionEvidence({
            model: "lead_source",
            supportingEvents: r.activity_date ? ["daily_activity"] : [],
            knownTouchpoints: 0,
            sampleSize: null,
            directOutcomeLinked: false,
            drilldownKey: null,
          });
          return `${evidence.coverage} — aggregate row`;
        },
      },
      {
        key: "value",
        label,
        align: "right",
        render: (r) => (fmt ? fmt(Number(r[field] ?? 0)) : String(r[field] ?? 0)),
      },
    ];

    let panel: {
      title: string;
      columns: DetailColumn<ActivityRow>[];
      rows: ActivityRow[];
      cap: ReturnType<typeof deriveCap>;
      working: ReturnType<typeof deriveWorking>;
    } | null = null;
    if (selected?.kind === "money" && selected.metric === "revenue") {
      const avgRevPerClose = closes ? revCents / closes : 0;
      const prevAvgRevPerClose = prevCloses ? prevRevCents / prevCloses : 0;
      panel = {
        title: "Revenue Generated",
        columns: activityColumns("total_revenue_cents", "Revenue", money),
        rows: activityRowsBy("total_revenue_cents"),
        cap: deriveMoneyCap(
          closes,
          avgRevPerClose,
          revCents,
          minCapSample,
          money,
          "Revenue Generated",
        ),
        working: deriveMoneyWorking(
          avgRevPerClose,
          prevAvgRevPerClose,
          closes,
          prevCloses,
          minCapSample,
          money,
          "revenue",
        ),
      };
    } else if (selected?.kind === "money") {
      panel = {
        title: "Cash Collected",
        columns: activityColumns("cash_collected_cents", "Cash", money),
        rows: activityRowsBy("cash_collected_cents"),
        cap: deriveMoneyCap(closes, avgCashPerClose, cashCents, minCapSample, money),
        working: deriveMoneyWorking(
          avgCashPerClose,
          prevAvgCashPerClose,
          closes,
          prevCloses,
          minCapSample,
          money,
        ),
      };
    } else if (selected?.kind === "activity") {
      const notAFunnelStage = {
        status: "insufficient_data" as const,
        sentence:
          "Daily aggregate activity, not a funnel stage — no upstream constraint to derive.",
      };
      panel = {
        title: selected.label,
        columns: activityColumns(selected.field, selected.label),
        rows: activityRowsBy(selected.field),
        cap: notAFunnelStage,
        working: notAFunnelStage,
      };
    } else if (selected) {
      const stages = selected.kind === "reach" ? reachStages : closeStages;
      const prevStages = selected.kind === "reach" ? prevReachStages : prevCloseStages;
      const fields = selected.kind === "reach" ? reachFields : closeFields;
      const stage = stages[selected.index];
      panel = stage
        ? {
            title: stage.label,
            columns: activityColumns(fields[selected.index], stage.label),
            rows: activityRowsBy(fields[selected.index]),
            cap: deriveCap(stages, selected.index, minCapSample),
            working: deriveWorking(stages, prevStages, minCapSample),
          }
        : null;
    }

    const moneySeries: MoneyPoint[] = daySeries.map((p) => ({
      d: p.d,
      cash: Number(p.cash_collected_cents ?? 0),
      revenue: Number(p.total_revenue_cents ?? 0),
    }));

    const kpiItems: KpiBandItem[] = [
      // Money-first (matches the Closer dashboard's hierarchy) — Cash
      // Collected and Revenue Generated lead the page for both DM Setter and
      // Inbound Dialer, ahead of the role-specific operational metrics.
      {
        key: "cash",
        label: "Cash Collected",
        // Matches the established "· FX unavailable" convention from
        // useMoney() — a real, currency-normalized total with some rows
        // excluded for lack of a resolvable historical rate, not a fake
        // number and not silently mixed-currency either.
        value: cashIncomplete ? `${money(cashCents)} · FX incomplete` : money(cashCents),
        spectrum: "hot",
        featured: true,
        emphasis: "strong",
        wide: true,
        deltaPct: pctDelta(cashCents, prevCashCents),
        priorValue: money(prevCashCents),
        empty: cashCents === 0 && !cashIncomplete,
        emptyHint: cashIncomplete
          ? "Some non-USD rows couldn't be converted (no historical FX rate available) and are excluded from this total."
          : "Log a close with cash collected to see this populate.",
        onClick: () => setSelected({ kind: "money", metric: "cash" }),
      },
      {
        key: "revenue",
        label: "Revenue Generated",
        value: revIncomplete ? `${money(revCents)} · FX incomplete` : money(revCents),
        spectrum: "hot",
        featured: true,
        emphasis: "subtle",
        wide: true,
        deltaPct: pctDelta(revCents, prevRevCents),
        priorValue: money(prevRevCents),
        empty: revCents === 0 && !revIncomplete,
        emptyHint: revIncomplete
          ? "Some non-USD rows couldn't be converted (no historical FX rate available) and are excluded from this total."
          : "Total contract value shows up once a deal closes.",
        onClick: () => setSelected({ kind: "money", metric: "revenue" }),
      },
      ...(isDialer
        ? [
            {
              key: "dials",
              label: "Dials",
              value: fmtN0(dials),
              spectrum: "cold" as const,
              emphasis: "subtle" as const,
              deltaPct: pctDelta(dials, prevDials),
              priorValue: fmtN0(prevDials),
              empty: dials === 0,
              emptyHint: 'Log your dial count in "Log day" to start tracking reach.',
              onClick: () => setSelected({ kind: "reach", index: 0 }),
            },
            {
              key: "connections",
              label: "Connections",
              value: fmtN0(conns),
              spectrum: "cold" as const,
              deltaPct: pctDelta(conns, prevConns),
              priorValue: fmtN0(prevConns),
              empty: conns === 0,
              emptyHint: 'Connections drive your pickup rate — log them in "Log day."',
              onClick: () => setSelected({ kind: "reach", index: 1 }),
            },
            {
              key: "qualified",
              label: "Qualified Convos",
              value: fmtN0(qualified),
              spectrum: "mid" as const,
              deltaPct: pctDelta(qualified, prevQualified),
              priorValue: fmtN0(prevQualified),
              empty: qualified === 0,
              emptyHint: "No qualified convos logged yet this range.",
              onClick: () => setSelected({ kind: "reach", index: 2 }),
            },
            {
              key: "sets",
              label: "Sets",
              value: fmtN0(sets),
              spectrum: "mid" as const,
              emphasis: "subtle" as const,
              deltaPct: pctDelta(sets, prevSets),
              priorValue: fmtN0(prevSets),
              empty: sets === 0,
              emptyHint: "Sets show up once a call actually gets booked.",
              onClick: () => setSelected({ kind: "reach", index: 3 }),
            },
          ]
        : [
            {
              key: "contacted",
              label: "Leads Contacted",
              value: fmtN0(contacted),
              spectrum: "cold" as const,
              emphasis: "subtle" as const,
              deltaPct: pctDelta(contacted, prevContacted),
              priorValue: fmtN0(prevContacted),
              empty: contacted === 0,
              emptyHint: 'Log outreach in "Log day" to start tracking reach.',
              onClick: () => setSelected({ kind: "reach", index: 0 }),
            },
            {
              key: "qualified",
              label: "Qualified Convos",
              value: fmtN0(qualified),
              spectrum: "mid" as const,
              deltaPct: pctDelta(qualified, prevQualified),
              priorValue: fmtN0(prevQualified),
              empty: qualified === 0,
              emptyHint: "No qualified convos logged yet this range.",
              onClick: () => setSelected({ kind: "reach", index: 1 }),
            },
            {
              key: "sets",
              label: "Sets",
              value: fmtN0(sets),
              spectrum: "mid" as const,
              emphasis: "subtle" as const,
              deltaPct: pctDelta(sets, prevSets),
              priorValue: fmtN0(prevSets),
              empty: sets === 0,
              emptyHint: "Sets show up once a call actually gets booked.",
              onClick: () => setSelected({ kind: "reach", index: 2 }),
            },
            {
              key: "inbound-dms",
              label: "Inbound DMs Sent",
              value: inboundDms == null ? "Unavailable" : fmtN0(inboundDms),
              spectrum: "mid" as const,
              empty: inboundDms == null,
              emptyHint: "Requires connected message events.",
              onClick:
                inboundDms == null
                  ? undefined
                  : () =>
                      setSelected({
                        kind: "activity",
                        field: "inbound_dms_sent",
                        label: "Inbound DMs Sent",
                      }),
            },
            {
              key: "outbound-dms",
              label: "Outbound DMs Sent",
              value: outboundDms == null ? "Unavailable" : fmtN0(outboundDms),
              spectrum: "mid" as const,
              empty: outboundDms == null,
              emptyHint: "Requires connected message events.",
              onClick:
                outboundDms == null
                  ? undefined
                  : () =>
                      setSelected({
                        kind: "activity",
                        field: "outbound_dms_sent",
                        label: "Outbound DMs Sent",
                      }),
            },
            {
              key: "followups",
              label: "Follow-ups Sent",
              value: followupsSent == null ? "Unavailable" : fmtN0(followupsSent),
              spectrum: "mid" as const,
              empty: followupsSent == null,
              emptyHint: "Requires connected message events.",
              onClick:
                followupsSent == null
                  ? undefined
                  : () =>
                      setSelected({
                        kind: "activity",
                        field: "followups_sent",
                        label: "Follow-ups Sent",
                      }),
            },
          ]),
      {
        key: "oncal",
        label: "Calls Booked",
        value: fmtN0(onCalendar),
        spectrum: "mid",
        deltaPct: pctDelta(onCalendar, prevOnCalendar),
        priorValue: fmtN0(prevOnCalendar),
        empty: onCalendar === 0,
        emptyHint: "Nothing on the calendar yet for this range.",
        onClick: () => setSelected({ kind: "close", index: 0 }),
      },
      {
        key: "showed",
        label: "Showed",
        value: fmtN0(showed),
        spectrum: "mid",
        deltaPct: pctDelta(showed, prevShowed),
        priorValue: fmtN0(prevShowed),
        empty: showed === 0,
        emptyHint: 'Mark calls as showed in "Log day" once they happen.',
        onClick: () => setSelected({ kind: "close", index: 1 }),
      },
      {
        key: "closes",
        label: "Closes",
        value: fmtN0(closes),
        spectrum: "hot",
        featured: true,
        deltaPct: pctDelta(closes, prevCloses),
        priorValue: fmtN0(prevCloses),
        empty: closes === 0,
        emptyHint: "No closes yet this range — they'll show up here.",
        onClick: () => setSelected({ kind: "close", index: 2 }),
      },
      {
        // Priority 2 — canonical source is `leads.status`/`calls.status ===
        // "disqualified"` for leads owned by this page's own roster (or the
        // selected rep), via `assigned_setter_id` — the real set/booking
        // relationship, not whoever last messaged the lead.
        key: "disqualified",
        label: "Disqualified Leads",
        value: fmtN0(dqCount),
        spectrum: "mid",
        deltaPct: pctDelta(dqCount, prevDqCount),
        priorValue: fmtN0(prevDqCount),
        invert: true,
        empty: dqCount === 0,
        emptyHint: "No disqualified leads attributed to this roster yet this range.",
        supportingOverride: dqOwnedLeadCount
          ? `${((dqCount / dqOwnedLeadCount) * 100).toFixed(1)}% of ${fmtN0(dqOwnedLeadCount)} owned leads · ${fmtN0(prevDqCount)} prior`
          : undefined,
        onClick: () => setDqPanelOpen(true),
      },
      ...(isDialer
        ? [
            {
              key: "averageCallLength",
              label: "Average Call Length",
              value: "Unavailable",
              spectrum: "cold" as const,
              empty: true,
              emptyHint: dialerCallDurationUnavailableReason,
            },
            {
              key: "averageTalkTime",
              label: "Average Talk Time",
              value: "Unavailable",
              spectrum: "cold" as const,
              empty: true,
              emptyHint: dialerCallDurationUnavailableReason,
            },
          ]
        : []),
    ];

    const pickupPct = dials ? (conns / dials) * 100 : null;
    const prevPickupPct = prevDials ? (prevConns / prevDials) * 100 : null;
    const qualDen = isDialer ? conns : contacted;
    const prevQualDen = isDialer ? prevConns : prevContacted;
    const qualPct = qualDen ? (qualified / qualDen) * 100 : null;
    const prevQualPct = prevQualDen ? (prevQualified / prevQualDen) * 100 : null;
    const setPct = qualified ? (sets / qualified) * 100 : null;
    const prevSetPct = prevQualified ? (prevSets / prevQualified) * 100 : null;
    const showPct = onCalendar ? (showed / onCalendar) * 100 : null;
    const prevShowPct = prevOnCalendar ? (prevShowed / prevOnCalendar) * 100 : null;
    const closeRatePct = showed ? (closes / showed) * 100 : null;
    const prevCloseRatePct = prevShowed ? (prevCloses / prevShowed) * 100 : null;

    const rateCharts: RateChartSpec[] = [
      ...(isDialer
        ? [
            {
              key: "pickup",
              label: "Pickup Rate",
              points: seriesRatePoints(daySeries, "connections", "dials"),
              currentPct: pickupPct,
              deltaPct: rateDelta(pickupPct, prevPickupPct),
              spectrum: "cold" as const,
              onClick: () => setSelected({ kind: "reach", index: 1 }),
            },
          ]
        : []),
      {
        key: "qualrate",
        label: "Qualified Convo Rate",
        points: seriesRatePoints(
          daySeries,
          "qualified_convos",
          isDialer ? "connections" : "leads_contacted",
        ),
        currentPct: qualPct,
        deltaPct: rateDelta(qualPct, prevQualPct),
        spectrum: "mid",
        onClick: () => setSelected({ kind: "reach", index: isDialer ? 2 : 1 }),
      },
      {
        key: "setrate",
        label: "Set Rate",
        points: seriesRatePoints(daySeries, "sets", "qualified_convos"),
        currentPct: setPct,
        deltaPct: rateDelta(setPct, prevSetPct),
        spectrum: "mid",
        onClick: () => setSelected({ kind: "reach", index: isDialer ? 3 : 2 }),
      },
      {
        key: "showrate",
        label: "Show Rate",
        points: seriesRatePoints(daySeries, "live_calls", "calls_on_calendar"),
        currentPct: showPct,
        deltaPct: rateDelta(showPct, prevShowPct),
        spectrum: "mid",
        onClick: () => setSelected({ kind: "close", index: 1 }),
      },
      {
        key: "closerate",
        label: "Close Rate",
        points: seriesRatePoints(daySeries, "closes", "live_calls"),
        currentPct: closeRatePct,
        deltaPct: rateDelta(closeRatePct, prevCloseRatePct),
        spectrum: "hot",
        onClick: () => setSelected({ kind: "close", index: 2 }),
      },
    ];

    const activityChartFields: Record<string, string> = {
      dials: "dials",
      connections: "connections",
      contacted: "leads_contacted",
      qualified: "qualified_convos",
      sets: "sets",
      oncal: "calls_on_calendar",
      showed: "live_calls",
      closes: "closes",
      cash: "cash_collected_cents",
      revenue: "total_revenue_cents",
    };
    const activityBarKeys = new Set([
      "dials",
      "connections",
      "contacted",
      "qualified",
      "sets",
      "oncal",
      "showed",
      "closes",
    ]);
    const chartedKpiItems = kpiItems.map((item) => {
      const field = activityChartFields[item.key];
      return field
        ? {
            ...item,
            spark: daySeries.map((point) => Number((point as Record<string, unknown>)[field] ?? 0)),
            sparkLabels: daySeries.map((point) => point.d),
            sparkVariant: activityBarKeys.has(item.key) ? ("bar" as const) : ("line" as const),
          }
        : item;
    });

    // Downsells (§12/§17) — its own clearly-named card, not a generic
    // "Additional Stats" leftover bucket. Lives with the primary sales
    // outcome KPIs (top) rather than trailing at the bottom of the page.
    const downsellsCard = (
      <KpiBand
        title="Downsells"
        items={[
          {
            key: "downsells",
            label: "Downsells",
            value: downsells.toLocaleString(),
            spectrum: "mid",
            deltaPct: pctDelta(downsells, prevDownsells),
            priorValue: prevDownsells.toLocaleString(),
            empty: !downsells,
            emptyHint: "No downsells logged in this range.",
          },
        ]}
      />
    );

    const top = (
      <>
        <KpiBand
          items={chartedKpiItems}
          title={
            isDialer
              ? "Inbound Dialer · Key Metrics"
              : "DM Setter Key Metrics / Primary Performance"
          }
        />
        {downsellsCard}
        {/* DM Assets & Pre-Call Engagement (§10) — downstream engagement/asset
            metrics, deliberately separated from core DM activity volume
            above so they don't compete with the primary KPIs. */}
        {!isDialer && (
          <KpiBand
            title="DM Assets & Pre-Call Engagement"
            items={[
              {
                key: "links-sent",
                label: "Links Sent",
                value: fmtN0(linksSent),
                spectrum: "mid",
                onClick: () =>
                  setSelected({ kind: "activity", field: "links_sent", label: "Links Sent" }),
              },
              {
                key: "links-clicked",
                label: "Links Clicked",
                value: linksClicked == null ? "Unavailable" : fmtN0(linksClicked),
                spectrum: "mid",
                empty: linksClicked == null,
                emptyHint: "Requires connected link events.",
                onClick:
                  linksClicked == null
                    ? undefined
                    : () =>
                        setSelected({
                          kind: "activity",
                          field: "links_clicked",
                          label: "Links Clicked",
                        }),
              },
              {
                key: "post-booking",
                label: "Post-booking Visits",
                value: postBookingVisits == null ? "Unavailable" : fmtN0(postBookingVisits),
                spectrum: "hot",
                empty: postBookingVisits == null,
                emptyHint: "Requires connected page events.",
              },
              {
                key: "precall",
                label: "Pre-call Watches",
                value: preCallWatches == null ? "Unavailable" : fmtN0(preCallWatches),
                spectrum: "hot",
                empty: preCallWatches == null,
                emptyHint: "Requires connected video events.",
              },
            ]}
          />
        )}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FunnelInstrument
              title="Reach"
              subtitle="Inbound Leads → Sets"
              stages={reachStages}
              onStageClick={(i) => setSelected({ kind: "reach", index: i })}
            />
            <FunnelInstrument
              title="Close"
              subtitle="Booked → Closed"
              stages={closeStages}
              onStageClick={(i) => setSelected({ kind: "close", index: i })}
            />
          </div>
          <MoneyInstrument
            series={moneySeries}
            payoutPct={payout?.pct}
            payoutCents={payout?.totalCents}
            cashRatePct={revCents ? (cashCents / revCents) * 100 : null}
            onCashClick={() => setSelected({ kind: "money", metric: "cash" })}
            fmtMoney={money}
          />
        </div>
        <VerifiedCashStrip role="setter" memberName={member === ALL_MEMBERS ? null : member} />
        <RateSmallMultiples charts={rateCharts} />
      </>
    );
    const secondary = (
      <>
        {panel && (
          <MetricDetailPanel
            open={!!selected}
            onOpenChange={(v) => !v && setSelected(null)}
            title={panel.title}
            subtitle={`${range.from} → ${range.to}`}
            columns={panel.columns}
            rows={panel.rows}
            rowKey={(r) => String(r.id ?? `${r.team_member_name}-${r.activity_date}`)}
            cap={panel.cap}
            working={panel.working}
            emptyRowsLabel="No entries in this date range."
          />
        )}
        <MetricDetailPanel
          open={dqPanelOpen}
          onOpenChange={setDqPanelOpen}
          title="Disqualified Leads"
          subtitle={`${range.from} → ${range.to}`}
          columns={[
            { key: "lead", label: "Lead", render: (r) => r.full_name || r.email || "—" },
            {
              key: "setter",
              label: isDialer ? "Dialer" : "Setter",
              render: (r) =>
                (r.assigned_setter_id && repNamesById[r.assigned_setter_id]) ||
                (r.assigned_setter_id ? `Rep ${r.assigned_setter_id.slice(0, 8)}` : "—"),
            },
            {
              key: "created",
              label: "Lead created",
              render: (r) => r.created_at?.slice(0, 10) ?? "—",
            },
          ]}
          rows={dqLeadRows}
          rowKey={(r) => r.id}
          cap={{
            status: "insufficient_data",
            sentence:
              "Disqualification can happen at any stage — no single upstream count to derive a loss estimate from.",
          }}
          working={{
            status: "insufficient_data",
            sentence:
              "A diagnostic count, not a funnel stage — no prior-stage comparison to derive.",
          }}
          emptyRowsLabel="No disqualified leads attributed to this roster in this date range."
        />
      </>
    );
    return { top, secondary, downsellsCard };
  })();

  return {
    role,
    title,
    subtitle,
    org,
    orgId,
    devBypass,
    getPerm,
    canLogDay,
    demoMode,
    qc,
    money,
    open,
    setOpen,
    selected,
    setSelected,
    dqPanelOpen,
    setDqPanelOpen,
    settingsFn,
    workspaceSettings,
    minCapSample,
    actionSearch,
    paletteNav,
    range,
    member,
    setMember,
    platformFilter,
    setPlatformFilter,
    sourceFilter,
    setSourceFilter,
    webinarFilter,
    setWebinarFilter,
    webinars,
    paidWebinars,
    organicWebinars,
    unclassifiedWebinars,
    webinarsById,
    speedWeekday,
    setSpeedWeekday,
    speedTimeWindow,
    setSpeedTimeWindow,
    speedRep,
    setSpeedRep,
    speedCampaign,
    setSpeedCampaign,
    speedSlaSelected,
    setSpeedSlaSelected,
    isDialer,
    commissions,
    payoutPct,
    lbMetric,
    setLbMetric,
    lbOverride,
    setLbOverride,
    lbRange,
    lbMetrics,
    allRows,
    targetAnchor,
    targetWindowStart,
    repKpiTargetsRaw,
    targetActivityRows,
    teamMemberRows,
    targetSpeedEvents,
    speedToLeadSlaActual,
    currentTargetsForRole,
    actualForTargetMetric,
    memberTargetCards,
    OPEN_LEAD_STATUSES,
    dialableLeads,
    offerTiers,
    teamMembers,
    repNamesById,
    roleTeamMembers,
    setterIdsByName,
    speedRepOptions,
    dqRange,
    fetchDqPeriod,
    dqCurr,
    dqPrev,
    roleSetterIds,
    selectedSetterIds,
    dqCountFor,
    dqCount,
    prevDqCount,
    dqLeadRows,
    dqOwnedLeadCount,
    dialableLeadIds,
    dialableLeadEvents,
    dialAttemptByLead,
    availableDialableLeads,
    markDialedFn,
    markDialedMutation,
    ticketTierSplit,
    activeLeadsTier,
    setActiveLeadsTier,
    activeLeadsDrilldownRows,
    rangeCalls,
    appointmentQuality,
    dialerCallDurationUnavailableReason,
    devBypassCallbacks,
    setDevBypassCallbacks,
    realCallbacks,
    callbacks,
    todayStr,
    callbackFunnel,
    loggedAlertKeys,
    logAlert,
    speedEvents,
    speedCampaignOptions,
    webinarFilteredSpeedEvents,
    speedSummary,
    operationalSpeedQueue,
    rows,
    page,
    setPage,
    pageCount,
    pagedRows,
    totalRows,
    pageSize,
    sum,
    observed,
    optionalMetric,
    inboundDms,
    outboundDms,
    replies,
    followupsSent,
    linksClicked,
    postBookingVisits,
    preCallWatches,
    dials,
    conns,
    contacted,
    linksSent,
    qualified,
    sets,
    onCalendar,
    showed,
    closes,
    downsells,
    prevRange,
    prevAllRows,
    prevRows,
    prevSum,
    prevDials,
    prevConns,
    prevContacted,
    prevLinksSent,
    prevQualified,
    prevSets,
    prevOnCalendar,
    prevShowed,
    prevCloses,
    prevDownsells,
    prevOptionalMetric,
    prevReplies,
    prevOutboundDms,
    getFxFn,
    fxPairs,
    fxRatesResult,
    fxRates,
    cashSum,
    revSum,
    prevCashSum,
    prevRevSum,
    cashCents,
    revCents,
    prevCashCents,
    prevRevCents,
    cashIncomplete,
    revIncomplete,
    daySeries,
    faqVideosRaw,
    faqVideos,
    parseObjections,
    rawObjectionCounts,
    rawPrevObjectionCounts,
    clusterObjections,
    distinctObjectionTexts,
    objectionClusterData,
    objectionEntries,
    momentum,
    scorecard,
    scorecardNames,
    radarColors,
    leaderboard,
    lbRows,
    lbPeople,
    activityHeatmap,
    create,
    activeReps,
    fmtN0,
    metricsBlocks,
  };
}

export type ActivityModuleState = ReturnType<typeof useActivityModule>;
