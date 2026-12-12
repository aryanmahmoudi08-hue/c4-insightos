import { useSearch, useNavigate } from "@tanstack/react-router";
import { linkPaymentsToCalls, type LinkCall } from "@/lib/payment-call-link";
import { useCommissions } from "@/hooks/use-commissions";
import { pifRate } from "@/lib/pif-rate";
import { useCallVolume } from "@/hooks/use-call-volume";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useResourcePermissions } from "@/hooks/use-resource-permission";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { buildDemoCoreDataset } from "@/lib/demo-fixtures";
import { useDateRange } from "@/hooks/use-date-range";
import { useServerFn } from "@tanstack/react-start";
import { getHistoricalFxRatesFn } from "@/lib/fx.functions";
import { collectFxPairs, sumNormalizedCents } from "@/lib/currency";
import { payoutFor, teamPayout } from "@/lib/commissions";
import { autoIngestCallSignalFn } from "@/lib/content-signals.functions";
import { captureCallLifecycleEventsFn } from "@/lib/dispatch.functions";
import { syncLeadStageFromCall } from "@/lib/crm-board.functions";
import { CLOSER_DISPOSITIONS, normalizeCloserDisposition } from "@/lib/operating-workflows";
import { useState, useMemo, useEffect } from "react";
import { toast } from "sonner";
import { type AttributionPath } from "@/components/attribution-path-panel";
import { groupBySourcePlatform } from "@/lib/attribution-flow";
import { ALL_MEMBERS } from "@/components/team-member-filter";
import { type ObjectionEntry, type FaqVideoLite } from "@/components/objection-instrument";
import { scoreText, pickTop, type MechanismKey } from "@/lib/content-mechanisms";
import { dailySeries, mergeBySourceTotal, priorPeriod } from "@/lib/trend";
import { clusterObjectionsFn } from "@/lib/objection-clustering.functions";
import { applyObjectionClusters } from "@/lib/objection-clustering";
import {
  getWorkspaceSettingsFn,
  DEFAULT_WORKSPACE_SETTINGS,
} from "@/lib/workspace-settings.functions";
import type { DateRange } from "@/components/date-range-picker";
import { mockCalls, mockCallObjectionStats } from "@/lib/dev-mock-data";
import { normalizeSocialPlatform, SOCIAL_PLATFORMS, platformMatches } from "@/lib/social-platform";
import { useWebinars } from "@/hooks/use-webinars";
import {
  ALL_WEBINARS_FILTER,
  matchesWebinarFilter,
  type WebinarFilterValue,
} from "@/lib/webinar-filter";
import { usePagination } from "@/components/glass-table";
import { fetchRepKpiTargets } from "@/lib/rep-kpi-targets";
import {
  KPI_DEFINITIONS,
  computeTargetProgress,
  currentTargetsAsOf,
  periodWindow,
} from "@/lib/kpi-targets";
import { actualFromCalls, sliceCallsToWindow, type CallActualRow } from "@/lib/rep-kpi-actuals";
import { useMoney } from "@/hooks/use-money";
import { useRepRoster } from "@/hooks/use-rep-roster";
import {
  buildCloserMetrics,
  DISPOSITION_OPTIONS,
  SELF_BOOKED,
  demoCloserCalls,
  type CloserLbPerson,
} from "./closer-shared";

/** Everything Closer computes before it renders, moved here unchanged. */
export function useCloserPage() {
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const { devBypass } = useAuth();
  // Setters and dialers for "Who set this call?" on the call report.
  const rosterForm = useRepRoster(orgId, devBypass);
  const commissions = useCommissions();
  const { demoMode } = useDemoMode();
  const qc = useQueryClient();
  const { getPerm } = useResourcePermissions();
  const canLogCall = getPerm("closer").can_edit;
  // Shadows the old module-level USD-only helper of the same name — every
  // existing fmtMoney(...) call site below is unchanged, but now resolves
  // through the global display-currency selection.
  const fmtMoney = useMoney();
  const closerMetrics = useMemo(() => buildCloserMetrics(fmtMoney), [fmtMoney]);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<
    | { kind: "close" | "pipeline"; index: number; metric?: string }
    | { kind: "money"; metric?: "cash" | "revenue" | "cashRate" }
    | { kind: "noshow"; index: 0 | 1 | 2 | 3 }
    | { kind: "attribution"; stageKey: string; sourceValue?: string }
    | { kind: "disposition"; source: "status" | "manual"; value: string; label: string }
    | {
        kind: "payment";
        metric:
          | "deposits"
          | "depositAmount"
          | "depositConversion"
          | "averageDepositPct"
          | "paymentPlanUptake"
          | "pifRate"
          | "onTimeRate"
          | "failedPaymentRate"
          | "failedPaymentCount"
          | "recoveredFailedPayments"
          | "depositToFullPayment"
          | "futureScheduledCash";
      }
    | null
  >(null);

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
  // Command palette's "Log Call" quick action lands here with ?action=log-call.
  const actionSearch = useSearch({ strict: false }) as { action?: string };
  const paletteNav = useNavigate();
  useEffect(() => {
    if (actionSearch.action === "log-call" && canLogCall) {
      setOpen(true);
      paletteNav({ search: {} as never, replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionSearch.action]);
  const { range } = useDateRange();
  const [member, setMember] = useState<string>(ALL_MEMBERS);
  const [platformFilter, setPlatformFilter] = useState("all");
  const [webinarFilter, setWebinarFilter] = useState<WebinarFilterValue>(ALL_WEBINARS_FILTER);
  const { webinars, paidWebinars, organicWebinars, unclassifiedWebinars, webinarsById } =
    useWebinars();
  // Part C3 — leaderboard's own metric selector + independent date range,
  // defaulting to inherit the page range until explicitly overridden.
  const [lbMetric, setLbMetric] = useState<string>("cash");
  const [lbOverride, setLbOverride] = useState<DateRange | null>(null);
  const lbRange = lbOverride ?? range;

  const { data: calls } = useQuery({
    queryKey: ["calls", orgId, range.from, range.to, devBypass, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (demoMode) return demoCloserCalls(range.from, range.to);
      type MockCallRow = {
        id: string;
        scheduled_for: string | null;
        status: string;
        showed: boolean;
        offer_made: boolean;
        closed: boolean;
        contract_value_cents: number | null;
        cash_collected_cents: number | null;
        original_currency?: string | null;
        deposit_cents: number | null;
        payment_plan: boolean | null;
        call_summary: string | null;
        recording_url: string | null;
        closer_name: string | null;
        lead_email: string | null;
        time_to_close_seconds: number | null;
        key_moment: string | null;
        disposition: string | null;
        duration_seconds: number | null;
        talk_seconds: number | null;
        recovered_from_call_id: string | null;
        setter_id: string | null;
        source_platform: string | null;
        source_format: string | null;
        source_content_id: string | null;
        source_campaign: string | null;
        // Follow-up detail fields (20260918090000_closer_followup_details.sql)
        // — optional and left unpopulated by every mock row below (Dev
        // Bypass/Demo Mode never fabricate follow-up data for this
        // feature), so they render the same honest "—" empty state real
        // legacy follow-up records without these fields do.
        eod_lead_status?: string | null;
        /** When the call was logged — PIF rate only counts closes logged
         *  since the payment-plan question existed (pif-rate.ts). */
        created_at?: string | null;
        requested_followup_at?: string | null;
        followup_amount_pitched_cents?: number | null;
        followup_reason?: string | null;
        followup_reason_other?: string | null;
        followup_notes?: string | null;
        leads: {
          id: string;
          full_name: string | null;
          handle: string | null;
          email: string | null;
        } | null;
      };
      if (devBypass) {
        // mockCalls() only fills the base scorecard fields — no lifecycle
        // attribution columns, no payment-plan flag, and no no-show/recovery
        // pairs — so under dev bypass (the only auth path available in this
        // sandbox) the No-show Recovery section and the lifecycle
        // attribution drilldowns added here would have nothing to show, not
        // because the feature is broken but because the shared mock fixture
        // never populates those columns. This enriches this page's own copy
        // of the mock rows with the same kind of data the real columns hold
        // (lifecycle tags, a payment-plan flag, a couple of no-show/recovery
        // pairs) — additive to the existing dev-only fixture, doesn't touch
        // dev-mock-data.ts (shared with hub-operating-metrics.tsx), and
        // changes nothing about how real org data is queried or computed.
        const platforms = ["instagram", "youtube", "referral"];
        const formats = ["reel", "post", "story"];
        const base: MockCallRow[] = (mockCalls() as MockCallRow[]).map((c, i) => ({
          ...c,
          payment_plan: i % 4 === 0,
          duration_seconds: c.showed ? 1800 + (i % 5) * 120 : null,
          talk_seconds: c.showed ? 1500 + (i % 5) * 90 : null,
          setter_id: i % 3 === 0 ? null : `mock-setter-${i % 3}`,
          source_platform: platforms[i % platforms.length],
          source_format: formats[i % formats.length],
          source_campaign: `Campaign ${String.fromCharCode(65 + (i % 3))}`,
          leads: {
            id: `mock-call-lead-${i}`,
            full_name: `Lead ${i + 1}`,
            handle: null,
            email: null,
          },
        }));
        const now = Date.now();
        const noShowPairs: MockCallRow[] = [
          {
            id: "mock-noshow-1",
            scheduled_for: new Date(now - 6 * 86400e3).toISOString(),
            status: "no_show",
            showed: false,
            offer_made: false,
            closed: false,
            contract_value_cents: 0,
            cash_collected_cents: 0,
            deposit_cents: 0,
            payment_plan: false,
            call_summary: null,
            recording_url: null,
            closer_name: "Dev Closer",
            lead_email: null,
            time_to_close_seconds: null,
            key_moment: null,
            disposition: "no_show",
            duration_seconds: null,
            talk_seconds: null,
            recovered_from_call_id: null,
            setter_id: "mock-setter-1",
            source_platform: "instagram",
            source_format: "reel",
            source_content_id: null,
            source_campaign: "Campaign A",
            leads: {
              id: "mock-noshow-lead-1",
              full_name: "Riley Sanders",
              handle: null,
              email: null,
            },
          },
          {
            id: "mock-recovered-1",
            scheduled_for: new Date(now - 3 * 86400e3).toISOString(),
            status: "closed",
            showed: true,
            offer_made: true,
            closed: true,
            contract_value_cents: 500_000,
            cash_collected_cents: 500_000,
            deposit_cents: 0,
            payment_plan: false,
            call_summary: null,
            recording_url: null,
            closer_name: "Dev Closer",
            lead_email: null,
            time_to_close_seconds: 1800,
            key_moment: null,
            disposition: "closed",
            duration_seconds: 2100,
            talk_seconds: 1800,
            recovered_from_call_id: "mock-noshow-1",
            setter_id: "mock-setter-1",
            source_platform: "instagram",
            source_format: "reel",
            source_content_id: null,
            source_campaign: "Campaign A",
            leads: {
              id: "mock-noshow-lead-1",
              full_name: "Riley Sanders",
              handle: null,
              email: null,
            },
          },
          {
            id: "mock-noshow-2",
            scheduled_for: new Date(now - 5 * 86400e3).toISOString(),
            status: "no_show",
            showed: false,
            offer_made: false,
            closed: false,
            contract_value_cents: 0,
            cash_collected_cents: 0,
            deposit_cents: 0,
            payment_plan: false,
            call_summary: null,
            recording_url: null,
            closer_name: "Dev Closer",
            lead_email: null,
            time_to_close_seconds: null,
            key_moment: null,
            disposition: "no_show",
            duration_seconds: null,
            talk_seconds: null,
            recovered_from_call_id: null,
            setter_id: "mock-setter-2",
            source_platform: "youtube",
            source_format: "post",
            source_content_id: null,
            source_campaign: "Campaign B",
            leads: {
              id: "mock-noshow-lead-2",
              full_name: "Drew Callahan",
              handle: null,
              email: null,
            },
          },
          {
            id: "mock-recovered-2",
            scheduled_for: new Date(now - 2 * 86400e3).toISOString(),
            status: "completed",
            showed: true,
            offer_made: true,
            closed: false,
            contract_value_cents: 0,
            cash_collected_cents: 0,
            deposit_cents: 0,
            payment_plan: false,
            call_summary: null,
            recording_url: null,
            closer_name: "Dev Closer",
            lead_email: null,
            time_to_close_seconds: null,
            key_moment: null,
            disposition: "no_close",
            duration_seconds: 1500,
            talk_seconds: 1200,
            recovered_from_call_id: "mock-noshow-2",
            setter_id: "mock-setter-2",
            source_platform: "youtube",
            source_format: "post",
            source_content_id: null,
            source_campaign: "Campaign B",
            leads: {
              id: "mock-noshow-lead-2",
              full_name: "Drew Callahan",
              handle: null,
              email: null,
            },
          },
          {
            id: "mock-noshow-3",
            scheduled_for: new Date(now - 4 * 86400e3).toISOString(),
            status: "no_show",
            showed: false,
            offer_made: false,
            closed: false,
            contract_value_cents: 0,
            cash_collected_cents: 0,
            deposit_cents: 0,
            payment_plan: false,
            call_summary: null,
            recording_url: null,
            closer_name: "Dev Closer",
            lead_email: null,
            time_to_close_seconds: null,
            key_moment: null,
            disposition: "no_show",
            duration_seconds: null,
            talk_seconds: null,
            recovered_from_call_id: null,
            setter_id: "mock-setter-1",
            source_platform: "referral",
            source_format: "story",
            source_content_id: null,
            source_campaign: "Campaign C",
            leads: { id: "mock-noshow-lead-3", full_name: "Avery Chen", handle: null, email: null },
          },
        ];
        return [...base, ...noShowPairs];
      }
      const { data, error } = await supabase
        .from("calls")
        .select(
          "id, created_at, scheduled_for, status, showed, offer_made, closed, contract_value_cents, cash_collected_cents, deposit_cents, original_currency, payment_plan, call_summary, recording_url, closer_name, lead_email, time_to_close_seconds, key_moment, disposition, duration_seconds, talk_seconds, recovered_from_call_id, setter_id, source_platform, source_format, source_content_id, source_campaign, eod_lead_status, requested_followup_at, followup_amount_pitched_cents, followup_reason, followup_reason_other, followup_notes, leads(id, full_name, handle, email)",
        )
        .eq("org_id", orgId!)
        .gte("scheduled_for", `${range.from}T00:00:00`)
        .lte("scheduled_for", `${range.to}T23:59:59`)
        .order("scheduled_for", { ascending: false, nullsFirst: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });

  // Which calls in range the closer set themselves (the call report's "Who
  // set this call?"), for the setter share of their payout. self_booked is
  // ahead of the generated types, hence the casts.
  const { data: selfSetCallIds } = useQuery({
    queryKey: ["closer-self-set", orgId, range.from, range.to, devBypass],
    enabled: !!orgId && !devBypass,
    queryFn: async (): Promise<Set<string>> => {
      const { data, error } = await supabase
        .from("calls")
        .select("id")
        .eq("org_id", orgId!)
        .eq("self_booked" as never, true as never)
        .gte("scheduled_for", `${range.from}T00:00:00`)
        .lte("scheduled_for", `${range.to}T23:59:59`)
        .limit(2000);
      if (error) throw error;
      return new Set((data ?? []).map((r) => r.id));
    },
  });

  // Rep KPI Target Engine (Priority 2) — "as of today," independent of this
  // page's own `range` (a separate, historical-browsing concept; see
  // kpi-targets.ts's periodWindow doc comment). One org-scoped fetch of this
  // month's raw call rows; each target slices its own daily/weekly/monthly
  // window out of the same batch.
  const targetAnchor = new Date().toISOString().slice(0, 10);
  const targetWindowStart = `${targetAnchor.slice(0, 7)}-01`;
  const { data: repKpiTargetsRaw } = useQuery({
    queryKey: ["rep-kpi-targets", orgId, "closer"],
    enabled: !!orgId && !devBypass,
    queryFn: () => fetchRepKpiTargets(orgId!, "closer"),
  });
  const { data: targetCallRows = [] } = useQuery({
    queryKey: ["target-call-rows", orgId, targetWindowStart, targetAnchor, devBypass],
    enabled: !!orgId,
    queryFn: async (): Promise<CallActualRow[]> => {
      if (devBypass) return mockCalls() as unknown as CallActualRow[];
      const { data, error } = await supabase
        .from("calls")
        .select(
          "closer_name, scheduled_for, showed, offer_made, closed, cash_collected_cents, contract_value_cents, status, original_currency",
        )
        .eq("org_id", orgId!)
        .gte("scheduled_for", `${targetWindowStart}T00:00:00`)
        .lte("scheduled_for", `${targetAnchor}T23:59:59`)
        .limit(1000);
      if (error) throw error;
      return (data ?? []) as unknown as CallActualRow[];
    },
  });
  const currentCloserTargets = useMemo(
    () => currentTargetsAsOf(repKpiTargetsRaw ?? [], targetAnchor),
    [repKpiTargetsRaw, targetAnchor],
  );
  const memberTargetCards = useMemo(() => {
    if (member === ALL_MEMBERS) return [];
    const forMember = currentCloserTargets.filter((t) => t.teamMemberName === member);
    return KPI_DEFINITIONS.closer.flatMap((def) => {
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
              actualValue: actualFromCalls(targetCallRows, member, def.key),
            }),
          },
        ];
      }
      return matches.map((t) => {
        const window = periodWindow(t.period, targetAnchor);
        const sliced = sliceCallsToWindow(targetCallRows, window.start, window.end);
        return {
          key: `${def.key}-${t.period}`,
          label: def.label,
          progress: computeTargetProgress({
            format: def.format,
            period: t.period,
            anchorISODate: targetAnchor,
            targetValue: t.targetValue,
            actualValue: actualFromCalls(sliced, member, def.key),
          }),
        };
      });
    });
  }, [member, currentCloserTargets, targetCallRows, targetAnchor]);

  // Leaderboard's own independently-ranged query (Part C3) — separate from the
  // page-range `calls` query above so overriding the leaderboard's date range
  // never touches the rest of the page.
  const { data: lbCalls } = useQuery({
    queryKey: ["closer-lb-calls", orgId, lbRange.from, lbRange.to, devBypass],
    // Mock Data ON must never leave this leaderboard silently showing real
    // org data next to the page's own demo-gated KPIs (item 14) — dev-mock-
    // data.ts fixtures are documented dev-bypass-only, so rather than
    // reusing them here, demo mode just doesn't fetch real rows and the
    // leaderboard shows an honest "not connected" state instead.
    enabled: !!orgId && !demoMode,
    queryFn: async () => {
      if (devBypass)
        return mockCalls() as unknown as {
          closer_name: string | null;
          showed: boolean;
          offer_made: boolean;
          closed: boolean;
          status: string;
          cash_collected_cents: number | null;
          deposit_cents: number | null;
        }[];
      const { data, error } = await supabase
        .from("calls")
        .select(
          "closer_name, showed, offer_made, closed, status, cash_collected_cents, deposit_cents",
        )
        .eq("org_id", orgId!)
        .gte("scheduled_for", `${lbRange.from}T00:00:00`)
        .lte("scheduled_for", `${lbRange.to}T23:59:59`)
        .limit(500);
      if (error) throw error;
      return data;
    },
  });

  const lbPeople = useMemo<CloserLbPerson[]>(() => {
    const byName = new Map<
      string,
      {
        booked: number;
        showed: number;
        offers: number;
        closes: number;
        cash: number;
        deposits: number;
      }
    >();
    for (const c of lbCalls ?? []) {
      if (!c.closer_name) continue;
      const x = byName.get(c.closer_name) ?? {
        booked: 0,
        showed: 0,
        offers: 0,
        closes: 0,
        cash: 0,
        deposits: 0,
      };
      x.booked += 1;
      if (c.showed) x.showed += 1;
      if (c.offer_made) x.offers += 1;
      if (c.closed || c.status === "closed") x.closes += 1;
      x.cash += c.cash_collected_cents ?? 0;
      if ((c.deposit_cents ?? 0) > 0) x.deposits += 1;
      byName.set(c.closer_name, x);
    }
    return Array.from(byName.entries()).map(([name, x]) => ({
      name,
      cash: x.cash,
      closes: x.closes,
      closeRate: x.showed ? (x.closes / x.showed) * 100 : null,
      showRate: x.booked ? (x.showed / x.booked) * 100 : null,
      offers: x.offers,
      avgCashCall: x.booked ? x.cash / x.booked : 0,
      deposits: x.deposits,
    }));
  }, [lbCalls]);

  // Pull setter/dialer day-log aggregates so the Closer Dashboard isn't empty
  // when closes & cash are logged through DM Setter / Inbound Dialer daily entries.
  const { data: setterAgg } = useQuery({
    queryKey: ["closer-setter-agg", orgId, range.from, range.to, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (demoMode) {
        return buildDemoCoreDataset()
          .setterActivity.filter(
            (a) => a.activity_date >= range.from && a.activity_date <= range.to,
          )
          .map((a) => ({
            activity_date: a.activity_date,
            calls_on_calendar: a.calls_on_calendar,
            live_calls: a.live_calls,
            closes: a.closes,
            downsells: 0,
            cash_collected_cents: a.cash_collected_cents,
            total_revenue_cents: a.total_revenue_cents,
            original_currency: "USD",
          }));
      }
      const { data } = await supabase
        .from("setter_activity")
        .select(
          "activity_date, calls_on_calendar, live_calls, closes, downsells, cash_collected_cents, total_revenue_cents, original_currency",
        )
        .eq("org_id", orgId!)
        .gte("activity_date", range.from)
        .lte("activity_date", range.to);
      return data ?? [];
    },
  });

  // Prior equivalent period — real deltas + trend sparklines on the hero and
  // "Enterprise metric visualizer" tiles (Part 2), replacing the hardcoded
  // decorative arrays this page shipped with during the visual redesign.
  const prevRange = useMemo(() => priorPeriod(range.from, range.to), [range.from, range.to]);
  // Bookings made in the range, beside the calls on the calendar in it. See
  // call-booking-metrics.ts.
  const { data: volume } = useCallVolume({ orgId, from: range.from, to: range.to, devBypass });
  const { data: prevVolume } = useCallVolume({
    orgId,
    from: prevRange.from,
    to: prevRange.to,
    devBypass,
  });
  const { data: prevCalls } = useQuery({
    queryKey: ["calls-prev", orgId, prevRange.from, prevRange.to, devBypass, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass)
        return [] as {
          closer_name: string | null;
          showed: boolean;
          offer_made: boolean;
          closed: boolean;
          status: string;
          cash_collected_cents: number | null;
          contract_value_cents: number | null;
          deposit_cents: number | null;
          original_currency?: string | null;
          scheduled_for: string | null;
        }[];
      if (demoMode) return demoCloserCalls(prevRange.from, prevRange.to);
      const { data, error } = await supabase
        .from("calls")
        .select(
          "closer_name, showed, offer_made, closed, status, cash_collected_cents, contract_value_cents, deposit_cents, original_currency, scheduled_for",
        )
        .eq("org_id", orgId!)
        .gte("scheduled_for", `${prevRange.from}T00:00:00`)
        .lte("scheduled_for", `${prevRange.to}T23:59:59`)
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const { data: prevSetterAgg } = useQuery({
    queryKey: ["closer-setter-agg-prev", orgId, prevRange.from, prevRange.to, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (demoMode) {
        return buildDemoCoreDataset()
          .setterActivity.filter(
            (a) => a.activity_date >= prevRange.from && a.activity_date <= prevRange.to,
          )
          .map((a) => ({
            activity_date: a.activity_date,
            calls_on_calendar: a.calls_on_calendar,
            live_calls: a.live_calls,
            closes: a.closes,
            downsells: 0,
            cash_collected_cents: a.cash_collected_cents,
            total_revenue_cents: a.total_revenue_cents,
            original_currency: "USD",
          }));
      }
      const { data } = await supabase
        .from("setter_activity")
        .select(
          "activity_date, calls_on_calendar, live_calls, closes, downsells, cash_collected_cents, total_revenue_cents, original_currency",
        )
        .eq("org_id", orgId!)
        .gte("activity_date", prevRange.from)
        .lte("activity_date", prevRange.to);
      return data ?? [];
    },
  });

  const { data: objections } = useQuery({
    queryKey: ["call-objections", orgId, range.from, range.to],
    // Same demo-mode isolation as the leaderboard above (item 14) — no
    // real objection records surfaced while Mock Data is on.
    enabled: !!orgId && !demoMode,
    queryFn: async () => {
      const { data } = await supabase
        .from("call_objections")
        .select("objection, resolved, created_at, call_stage, category, call_id")
        .eq("org_id", orgId!)
        .gte("created_at", `${range.from}T00:00:00`)
        .lte("created_at", `${range.to}T23:59:59`);
      return data ?? [];
    },
  });

  // Prior-window objection counts, for the "rising/falling" trend on the
  // objection instrument — same objection text, matched by exact string.
  const { data: prevObjections } = useQuery({
    queryKey: ["call-objections-prev", orgId, prevRange.from, prevRange.to],
    enabled: !!orgId,
    queryFn: async () => {
      const { data } = await supabase
        .from("call_objections")
        .select("objection")
        .eq("org_id", orgId!)
        .gte("created_at", `${prevRange.from}T00:00:00`)
        .lte("created_at", `${prevRange.to}T23:59:59`);
      return data ?? [];
    },
  });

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

  const { data: leadList } = useQuery({
    queryKey: ["leads-min", orgId],
    enabled: !!orgId && open,
    queryFn: async () => {
      const { data } = await supabase
        .from("leads")
        .select("id, full_name, handle, email")
        .eq("org_id", orgId!)
        .limit(200);
      return data ?? [];
    },
  });

  // calls.source_webinar_id is real (the additive analytics migration) but
  // not yet in the generated client type snapshot, and isn't worth losing
  // the main `calls` query's strict typing over — fetched as its own small,
  // narrowly-typed lookup instead (same eslint-disable convention already
  // used by webinar-analytics.tsx for these untyped webinar tables/columns).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const webinarLinkDb = supabase as any;
  const { data: callWebinarLinks } = useQuery({
    queryKey: ["calls-webinar-links", orgId, range.from, range.to, devBypass, demoMode],
    enabled: !!orgId && (calls?.length ?? 0) > 0,
    queryFn: async (): Promise<Array<{ id: string; source_webinar_id: string | null }>> => {
      if (devBypass || demoMode) return [];
      const { data, error } = await webinarLinkDb
        .from("calls")
        .select("id, source_webinar_id")
        .eq("org_id", orgId!)
        .gte("scheduled_for", `${range.from}T00:00:00`)
        .lte("scheduled_for", `${range.to}T23:59:59`)
        .limit(500);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; source_webinar_id: string | null }>;
    },
  });
  const callWebinarById = useMemo(
    () => new Map((callWebinarLinks ?? []).map((c) => [c.id, c.source_webinar_id])),
    [callWebinarLinks],
  );

  const list = (calls ?? []).filter((c) => {
    const matchesMember = member === ALL_MEMBERS || c.closer_name === member;
    const source = String((c as Record<string, unknown>).source_platform ?? "").trim();
    // Webinar is a nested branch of Platform, not a separate filter — only
    // one of the two facets is active at a time, matching the merged control.
    const matchesPlatformOrWebinar =
      platformFilter === "__webinar__"
        ? matchesWebinarFilter(webinarFilter, callWebinarById.get(c.id) ?? null, webinarsById)
        : platformMatches(source, platformFilter as (typeof SOCIAL_PLATFORMS)[number] | "all");
    return matchesMember && matchesPlatformOrWebinar;
  });
  const {
    page: callsPage,
    setPage: setCallsPage,
    pageCount: callsPageCount,
    paged: pagedCalls,
    total: callsTotal,
    pageSize: callsPageSize,
  } = usePagination(list, 25);
  // Closer Scorecard tab's own detail table — the closer equivalent of
  // "DM Setter Input," row-per-call for the same date range, unfiltered by
  // the member/platform picker (same convention as the radar above it).
  const {
    page: scorecardTablePage,
    setPage: setScorecardTablePage,
    pageCount: scorecardTablePageCount,
    paged: pagedScorecardCalls,
    total: scorecardTableTotal,
  } = usePagination((calls ?? []) as typeof list, 25);
  // Per-call totals
  const callsBooked = list.length;
  const callsShowed = list.filter((c) => c.showed).length;
  const callsOffers = list.filter((c) => c.offer_made).length;
  const callsClosed = list.filter((c) => c.closed || c.status === "closed").length;
  // Day-log totals (org-wide, no per-rep filter — these aren't attributed per-closer)
  const setterRows = setterAgg ?? [];
  const setBooked = setterRows.reduce((s, r) => s + (r.calls_on_calendar ?? 0), 0);
  const setShowed = setterRows.reduce((s, r) => s + (r.live_calls ?? 0), 0);
  const setClosed = setterRows.reduce((s, r) => s + (r.closes ?? 0), 0);
  const setDowns = setterRows.reduce((s, r) => s + (r.downsells ?? 0), 0);
  // Remediation (metric-dictionary audit): calls.cash_collected_cents/
  // contract_value_cents and setter_activity.cash_collected_cents/
  // total_revenue_cents store whatever amount was typed in, tagged with a
  // real original_currency but never converted — summing raw cents across
  // mixed-currency rows previously treated non-USD amounts as USD. Normalize
  // each source to USD cents before the existing Math.max() dedup (left
  // otherwise untouched — that's a separate, already-reviewed "which source
  // is bigger" choice, not part of this fix).
  const getFxFn = useServerFn(getHistoricalFxRatesFn);
  const currFxPairs = useMemo(() => {
    const dedupe = new Map<string, { currency: string; date: string }>();
    for (const p of [
      ...collectFxPairs(
        list,
        (c) => c.original_currency,
        (c) => c.scheduled_for?.slice(0, 10),
      ),
      ...collectFxPairs(
        setterRows,
        (r) => r.original_currency,
        (r) => r.activity_date,
      ),
    ]) {
      dedupe.set(`${p.currency}|${p.date}`, p);
    }
    return Array.from(dedupe.values());
  }, [list, setterRows]);
  const { data: currFxResult } = useQuery({
    queryKey: ["closer-fx", currFxPairs.map((p) => `${p.currency}|${p.date}`).join(",")],
    enabled: currFxPairs.length > 0,
    staleTime: 1000 * 60 * 60,
    queryFn: () => getFxFn({ data: { pairs: currFxPairs } }),
  });
  const currFxRates = currFxResult?.rates ?? {};
  const callsCashSum = useMemo(
    () =>
      sumNormalizedCents(
        list,
        (c) => c.cash_collected_cents,
        (c) => c.original_currency,
        (c) => c.scheduled_for?.slice(0, 10),
        currFxRates,
      ),
    [list, currFxRates],
  );
  const callsRevSum = useMemo(
    () =>
      sumNormalizedCents(
        list,
        (c) => c.contract_value_cents,
        (c) => c.original_currency,
        (c) => c.scheduled_for?.slice(0, 10),
        currFxRates,
      ),
    [list, currFxRates],
  );
  const setCashSum = useMemo(
    () =>
      sumNormalizedCents(
        setterRows,
        (r) => r.cash_collected_cents,
        (r) => r.original_currency,
        (r) => r.activity_date,
        currFxRates,
      ),
    [setterRows, currFxRates],
  );
  const setRevSum = useMemo(
    () =>
      sumNormalizedCents(
        setterRows,
        (r) => r.total_revenue_cents,
        (r) => r.original_currency,
        (r) => r.activity_date,
        currFxRates,
      ),
    [setterRows, currFxRates],
  );
  const callsCash = callsCashSum.usdCents;
  const callsRev = callsRevSum.usdCents;
  const setCash = setCashSum.usdCents;
  const setRev = setRevSum.usdCents;
  const moneyFxIncomplete =
    !callsCashSum.isComplete ||
    !callsRevSum.isComplete ||
    !setCashSum.isComplete ||
    !setRevSum.isComplete;
  // Use max() of each source to avoid double-counting same dollars while still
  // surfacing whichever source actually has data. Per-rep filter falls back to call rows.
  const useDayLogs = member === ALL_MEMBERS;
  const onCalendar = useDayLogs ? Math.max(callsBooked, setBooked) : callsBooked;
  const showed = useDayLogs ? Math.max(callsShowed, setShowed) : callsShowed;
  const offers = callsOffers;
  const closes = useDayLogs ? Math.max(callsClosed, setClosed) : callsClosed;
  const downsells = useDayLogs ? setDowns : 0;
  const cashCents = useDayLogs ? Math.max(callsCash, setCash) : callsCash;
  const revCents = useDayLogs ? Math.max(callsRev, setRev) : callsRev;
  // What's owed (Settings → Commissions; rules in src/lib/commissions.ts):
  // each closer at their own rate, plus the setter share on calls they set
  // themselves. Cash per closer comes from their call rows; when the day
  // logs carry more cash than the call rows, nobody's share of the extra is
  // known, so the whole total goes at the role rate instead.
  const closerPayout = useMemo(() => {
    const sum = (rows: typeof list) =>
      sumNormalizedCents(
        rows,
        (c) => c.cash_collected_cents,
        (c) => c.original_currency,
        (c) => c.scheduled_for?.slice(0, 10),
        currFxRates,
      ).usdCents;
    const selfSet = (rows: typeof list) => sum(rows.filter((c) => selfSetCallIds?.has(c.id)));
    const closerIdFor = (name: string | null) => {
      const n = (name ?? "").trim().toLowerCase();
      const hits = rosterForm.all.filter(
        (r) => r.role === "closer" && r.name.trim().toLowerCase() === n,
      );
      return hits.length === 1 ? hits[0].id : null;
    };
    if (member !== ALL_MEMBERS) {
      const p = payoutFor({
        kind: "closer",
        memberId: closerIdFor(member),
        rates: commissions,
        cashCents,
        selfSetCashCents: selfSet(list),
      });
      return (
        p && {
          pct: p.pct as number | undefined,
          totalCents: p.totalCents,
          selfSetCents: p.selfSet?.cents ?? 0,
        }
      );
    }
    if (cashCents > callsCash) {
      const p = payoutFor({
        kind: "closer",
        rates: { ...commissions, byMember: {} },
        cashCents,
        selfSetCashCents: selfSet(list),
      });
      return (
        p && {
          pct: p.pct as number | undefined,
          totalCents: p.totalCents,
          selfSetCents: p.selfSet?.cents ?? 0,
        }
      );
    }
    const byCloser = new Map<string, typeof list>();
    for (const c of list) {
      const k = c.closer_name ?? "";
      byCloser.set(k, [...(byCloser.get(k) ?? []), c]);
    }
    const t = teamPayout(
      [...byCloser].map(([name, rows]) => ({
        memberId: closerIdFor(name),
        cashCents: sum(rows),
        selfSetCashCents: selfSet(rows),
      })),
      "closer",
      commissions,
    );
    const ownRates = Object.keys(commissions.byMember ?? {}).length > 0;
    return (
      t && {
        pct: ownRates ? undefined : (commissions.closerPct ?? undefined),
        totalCents: t.totalCents,
        selfSetCents: t.selfSetCents,
      }
    );
  }, [
    member,
    list,
    cashCents,
    callsCash,
    commissions,
    selfSetCallIds,
    rosterForm.all,
    currFxRates,
  ]);
  const depositCount = list.filter((c) => (c.deposit_cents ?? 0) > 0).length;
  const depositAmountCents = list.reduce((sum, call) => sum + (call.deposit_cents ?? 0), 0);
  const paymentPlanCount = list.filter((call) => call.payment_plan === true).length;
  const pif = pifRate(list);
  const depositConversionPct = closes > 0 ? (depositCount / closes) * 100 : null;
  const averageDepositPct =
    depositCount > 0 ? (depositAmountCents / Math.max(1, revCents)) * 100 : null;
  const dispositionMix = useMemo(() => {
    const counts = new Map<string, number>();
    for (const call of list) {
      const disposition = normalizeCloserDisposition(call.status, call.closed, call.offer_made);
      counts.set(disposition, (counts.get(disposition) ?? 0) + 1);
    }
    return CLOSER_DISPOSITIONS.map((item) => ({
      ...item,
      count: counts.get(item.value) ?? 0,
    })).filter((item) => item.count > 0 || list.length === 0);
  }, [list]);
  // Canonical disqualification count (Priority 2) — the exact same
  // normalizeCloserDisposition("not_qualified") mapping the disposition mix
  // above already uses for `status === "disqualified"`, so this tile and
  // that chart can never disagree. No second taxonomy, no new column.
  // (prevDqCount is computed further below, once prevList exists.)
  const dqCount = useMemo(
    () =>
      list.filter(
        (c) => normalizeCloserDisposition(c.status, c.closed, c.offer_made) === "not_qualified",
      ).length,
    [list],
  );
  // Closer-logged disposition mix (spec section 5's exact taxonomy) — the
  // closer's own reason for the outcome, separate from the verified
  // status-derived dispositionMix above. "Not logged" covers calls entered
  // before this field existed, or where the closer skipped it.
  const manualDispositionMix = useMemo(() => {
    const counts = new Map<string, number>();
    let notLogged = 0;
    for (const call of list) {
      if (!call.disposition) {
        notLogged += 1;
        continue;
      }
      counts.set(call.disposition, (counts.get(call.disposition) ?? 0) + 1);
    }
    const rows: { value: string; label: string; count: number }[] = DISPOSITION_OPTIONS.map(
      (item) => ({ ...item, count: counts.get(item.value) ?? 0 }),
    ).filter((item) => item.count > 0);
    if (notLogged) rows.push({ value: "not_logged", label: "Not logged", count: notLogged });
    return rows;
  }, [list]);
  const callDurations = list.map((c) => c.duration_seconds).filter((v): v is number => v != null);
  const callTalkSeconds = list.map((c) => c.talk_seconds).filter((v): v is number => v != null);
  const avgCallDurationSeconds = callDurations.length
    ? callDurations.reduce((s, v) => s + v, 0) / callDurations.length
    : null;
  const avgTalkSeconds = callTalkSeconds.length
    ? callTalkSeconds.reduce((s, v) => s + v, 0) / callTalkSeconds.length
    : null;
  // Talk/listen ratio needs both talk time AND total duration on the same
  // call to be meaningful (listen time = duration - talk time).
  const talkListenPairs = list.filter(
    (c) => c.duration_seconds != null && c.talk_seconds != null && c.duration_seconds > 0,
  );
  const avgTalkListenRatioPct = talkListenPairs.length
    ? (talkListenPairs.reduce((s, c) => s + c.talk_seconds! / c.duration_seconds!, 0) /
        talkListenPairs.length) *
      100
    : null;
  // Payment-plan quality (spec section 5) — real payments ledger, joined by
  // call_id, scoped to this range's calls. Was previously hardcoded
  // "Unavailable"; the payments table exists and is queryable, so this is
  // wired for real instead of left as a permanent placeholder.
  const listCallIds = useMemo(() => list.map((c) => c.id), [list]);
  // Payments rarely carry a call id (no processor webhook sends one), so they
  // are tied to calls through client → lead → that lead's call instead
  // (payment-call-link.ts) — the same path the sale announcement uses.
  const linkCalls = useMemo<LinkCall[]>(
    () =>
      list.map((c) => ({
        id: c.id,
        lead_id: (c.leads as { id?: string } | null)?.id ?? null,
        closed: c.closed ?? null,
        scheduled_for: c.scheduled_for ?? null,
      })),
    [list],
  );
  const { data: callPayments = [] } = useQuery({
    queryKey: ["closer-call-payments", orgId, listCallIds.join(",")],
    enabled: !!orgId && listCallIds.length > 0 && !devBypass,
    queryFn: async () => {
      type Pay = {
        id: string;
        call_id: string | null;
        client_id: string | null;
        amount_cents: number;
        status: string;
        collected_at: string;
      };
      const cols = "id, call_id, client_id, amount_cents, status, collected_at";
      const chunks = <T,>(xs: T[]) =>
        Array.from({ length: Math.ceil(xs.length / 200) }, (_, i) =>
          xs.slice(i * 200, i * 200 + 200),
        );
      const leadIds = [...new Set(linkCalls.map((c) => c.lead_id).filter((x): x is string => !!x))];
      const clients: Array<{ id: string; lead_id: string | null }> = [];
      for (const ids of chunks(leadIds)) {
        const { data, error } = await supabase
          .from("clients")
          .select("id, lead_id")
          .eq("org_id", orgId!)
          .in("lead_id", ids);
        if (error) throw error;
        clients.push(...(data ?? []));
      }
      const byId = new Map<string, Pay>();
      for (const ids of chunks(listCallIds)) {
        const { data, error } = await supabase
          .from("payments")
          .select(cols)
          .eq("org_id", orgId!)
          .in("call_id", ids);
        if (error) throw error;
        for (const p of (data ?? []) as Pay[]) byId.set(p.id, p);
      }
      for (const ids of chunks(clients.map((c) => c.id))) {
        const { data, error } = await supabase
          .from("payments")
          .select(cols)
          .eq("org_id", orgId!)
          .in("client_id", ids);
        if (error) throw error;
        for (const p of (data ?? []) as Pay[]) byId.set(p.id, p);
      }
      const inList = new Set(listCallIds);
      return linkPaymentsToCalls(linkCalls, clients, [...byId.values()]).filter(
        (p) => p.call_id && inList.has(p.call_id),
      );
    },
  });
  // Whether payments can be tied to calls at all for this org (any payment
  // with a call or a client). Until one can, the stats below that depend on
  // "how much was collected against this call" stay Unavailable rather than
  // reading a missing link as $0 collected.
  const { data: orgHasLinkedPayments = false } = useQuery({
    queryKey: ["closer-org-has-linked-payments", orgId],
    enabled: !!orgId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payments")
        .select("id")
        .eq("org_id", orgId!)
        .or("call_id.not.is.null,client_id.not.is.null")
        .limit(1);
      if (error) throw error;
      return (data ?? []).length > 0;
    },
  });
  const paymentQualityStats = useMemo(() => {
    const total = callPayments.length;
    const failedPayments = callPayments.filter((p) => p.status === "failed");
    const failed = failedPayments.length;
    const onTime = callPayments.filter((p) => p.status === "paid").length;
    const collectedByCall = new Map<string, number>();
    for (const p of callPayments) {
      if (p.status !== "paid" || !p.call_id) continue;
      collectedByCall.set(p.call_id, (collectedByCall.get(p.call_id) ?? 0) + p.amount_cents);
    }
    // True only when we have real evidence that call-level payment linkage
    // works for this org (either a linked payment fell inside this range,
    // or the org-wide check above found one elsewhere). Everything below
    // that depends on "how much has actually been collected against this
    // call" must stay null/Unavailable when this is false — a payment
    // existing with no call_id is evidence of a missing link, not evidence
    // that $0 was collected.
    const hasReliableCallLinkage = collectedByCall.size > 0 || orgHasLinkedPayments;
    const paymentPlanCalls = list.filter(
      (c) => c.payment_plan && (c.contract_value_cents ?? 0) > 0,
    );
    const depositedCalls = paymentPlanCalls.filter((c) => (c.deposit_cents ?? 0) > 0);
    const fullyPaid = depositedCalls.filter(
      (c) => (collectedByCall.get(c.id) ?? 0) >= (c.contract_value_cents ?? 0),
    );
    const futureScheduledCents = hasReliableCallLinkage
      ? paymentPlanCalls.reduce((sum, c) => {
          const remaining = (c.contract_value_cents ?? 0) - (collectedByCall.get(c.id) ?? 0);
          return sum + Math.max(0, remaining);
        }, 0)
      : null;
    // Recovered failed payments: schema has no explicit retry/recovery link
    // between payment rows, so this is inferred — real evidence (a later
    // "paid" payment on the same call as a real "failed" one), not a direct
    // recovery record. Labeled as inferred wherever it's shown.
    const recoveredCalls = new Set<string>();
    for (const failedPayment of failedPayments) {
      if (!failedPayment.call_id) continue;
      const recoveredLater = callPayments.some(
        (p) =>
          p.call_id === failedPayment.call_id &&
          p.status === "paid" &&
          new Date(p.collected_at).getTime() > new Date(failedPayment.collected_at).getTime(),
      );
      if (recoveredLater) recoveredCalls.add(failedPayment.call_id);
    }
    const futureScheduledCallIds = hasReliableCallLinkage
      ? paymentPlanCalls
          .filter((c) => (c.contract_value_cents ?? 0) - (collectedByCall.get(c.id) ?? 0) > 0)
          .map((c) => c.id)
      : [];
    return {
      total,
      failedCount: failed,
      onTimeRatePct: total ? (onTime / total) * 100 : null,
      failedRatePct: total ? (failed / total) * 100 : null,
      recoveredFailedCount: recoveredCalls.size,
      recoveredCallIds: Array.from(recoveredCalls),
      // Unavailable (not 0%) when we have deposited calls but no reliable
      // evidence of how much has actually been collected against them —
      // "0 of N reached full payment" would otherwise misreport a linkage
      // gap as a real payment-quality signal.
      depositToFullPaymentPct:
        depositedCalls.length && hasReliableCallLinkage
          ? (fullyPaid.length / depositedCalls.length) * 100
          : null,
      depositedCallIds: depositedCalls.map((c) => c.id),
      hasReliableCallLinkage,
      futureScheduledCents,
      futureScheduledCallIds,
    };
  }, [callPayments, list, orgHasLinkedPayments]);

  const { data: coachingReviewCount = 0 } = useQuery({
    queryKey: ["coaching-review-count", orgId, range.from, range.to],
    enabled: !!orgId,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("call_coaching_reviews")
        .select("id", { count: "exact", head: true })
        .eq("org_id", orgId!)
        .gte("created_at", `${range.from}T00:00:00`)
        .lte("created_at", `${range.to}T23:59:59`);
      if (error) throw error;
      return count ?? 0;
    },
  });
  // Closer lifecycle attribution (spec section 5) — one linear read of this
  // same `list`, so it complements (doesn't add to) the other attribution
  // views: it's the same calls counted along a different axis, not a second
  // revenue source layered on top.
  // Real per-platform breakdown feeding the lifecycle below (Priority 5) —
  // replaces a single "Original Channel: N" aggregate count, which visually
  // implied one linear path when the reality is several distinct real
  // sources (Instagram/TikTok/YouTube/...) converging on the same downstream
  // campaign/capture/setter/booked/cash sequence. Every group here is a real
  // count over `list` (the same calls driving every other number on this
  // page) — normalizeSocialPlatform never invents a platform, it only
  // classifies what source_platform/source_connector actually say, with
  // "Unknown / Unattributed" for calls that have neither.
  const channelSources = useMemo(
    () =>
      groupBySourcePlatform(
        list.filter((c) => c.source_platform),
        (c) => c.source_platform,
      ),
    [list],
  );

  const closerLifecyclePath: AttributionPath[] = useMemo(
    () => [
      {
        id: "closer-lifecycle",
        label:
          "Channel → campaign/content → capture mechanism → setter/dialer → booked → offer → payment plan → cash",
        sources: channelSources.map((s) => ({
          key: s.label,
          label: s.label,
          value: s.count,
          onOpenRecords: () =>
            setSelected({ kind: "attribution", stageKey: "channel", sourceValue: s.label }),
        })),
        stages: (() => {
          const openStage = (key: string) => () =>
            setSelected({ kind: "attribution", stageKey: key });
          const campaignCount =
            new Set(
              list
                .map(
                  (c) =>
                    (c as Record<string, unknown>).source_campaign ??
                    (c as Record<string, unknown>).source_content_id,
                )
                .filter(Boolean),
            ).size || null;
          const captureCount =
            new Set(list.map((c) => (c as Record<string, unknown>).source_format).filter(Boolean))
              .size || null;
          const setterCount = list.filter((c) => c.setter_id).length;
          const offerCount = list.filter((c) => c.offer_made).length;
          return [
            {
              key: "campaign",
              label: "Campaign / Content",
              value: campaignCount,
              detail: "Distinct campaigns / content pieces",
              onOpenRecords: campaignCount ? openStage("campaign") : undefined,
            },
            {
              key: "capture",
              label: "Capture Mechanism",
              value: captureCount,
              detail: "Distinct capture formats",
              onOpenRecords: captureCount ? openStage("capture") : undefined,
            },
            {
              key: "setter",
              label: "Setter / Dialer",
              value: setterCount,
              detail: "Calls with a setter/dialer attached",
              onOpenRecords: setterCount ? openStage("setter") : undefined,
            },
            {
              key: "booked",
              label: "Booked Call",
              value: list.length,
              detail: "Calls in range",
              onOpenRecords: list.length ? openStage("booked") : undefined,
            },
            {
              key: "offer",
              label: "Offer / Product",
              value: offerCount,
              detail: "Offer made",
              onOpenRecords: offerCount ? openStage("offer") : undefined,
            },
            {
              key: "payment",
              label: "Payment Plan",
              value: paymentPlanCount,
              detail: "Payment-plan calls",
              onOpenRecords: paymentPlanCount ? openStage("payment") : undefined,
            },
            {
              key: "cash",
              label: "Cash Collected",
              value: cashCents ? Math.round(cashCents / 100) : 0,
              detail: fmtMoney(cashCents),
              onOpenRecords: cashCents ? openStage("cash") : undefined,
            },
            {
              key: "retention",
              label: "Retention / Refund",
              value: null,
              detail: "Lives on Payments' mentee renewal panel, not on calls — not connected here",
            },
          ];
        })(),
      },
    ],
    [list, paymentPlanCount, cashCents, channelSources, fmtMoney],
  );
  // Revenue Source Mix (Section F) — the same per-channel groups as
  // channelSources above, read as a money-first table instead of a lifecycle
  // path. No new query: every figure below is derived from `list`, the same
  // calls already driving every other number on this page. `calls` has no
  // refund/default column (see supabase/migrations), so that column is
  // honestly reported as untracked rather than backed into from payment
  // status, which would conflate a different concept (payment-plan failure).
  const revenueSourceMix = useMemo(
    () =>
      channelSources.map((s) => {
        const rows = list.filter(
          (c) => c.source_platform && normalizeSocialPlatform(c.source_platform) === s.label,
        );
        const shows = rows.filter((c) => c.showed).length;
        const qualified = rows.filter((c) => c.showed && c.status !== "disqualified").length;
        const offersForSource = rows.filter((c) => c.offer_made).length;
        const closesForSource = rows.filter((c) => c.closed || c.status === "closed").length;
        const contractedCents = rows.reduce((sum, c) => sum + (c.contract_value_cents ?? 0), 0);
        const cashForSource = rows.reduce((sum, c) => sum + (c.cash_collected_cents ?? 0), 0);
        // Share of this source's payments that failed or were refunded,
        // from payments tied to its calls (payment-call-link.ts).
        const sourceCallIds = new Set(rows.map((c) => c.id));
        const sourcePayments = callPayments.filter(
          (p) => p.call_id && sourceCallIds.has(p.call_id),
        );
        const badPayments = sourcePayments.filter(
          (p) => p.status === "failed" || p.status === "refunded",
        ).length;
        return {
          refundDefaultRatePct: sourcePayments.length
            ? (badPayments / sourcePayments.length) * 100
            : null,
          label: s.label,
          shows,
          qualified,
          offers: offersForSource,
          closes: closesForSource,
          closeRatePct: shows ? (closesForSource / shows) * 100 : null,
          contractedCents,
          cashCollectedCents: cashForSource,
          collectionRatePct: contractedCents ? (cashForSource / contractedCents) * 100 : null,
        };
      }),
    [list, channelSources, callPayments],
  );
  const avgCashPerBooked = onCalendar ? cashCents / onCalendar : 0;
  const avgCashPerShowed = showed ? cashCents / showed : 0;
  const avgCashPerClosed = closes ? cashCents / closes : 0;

  // Prior-period totals — same dual-source max() logic as the current period
  // above. This query doesn't select `id`, so there's no join path to
  // `source_webinar_id` here — Webinar stays a no-op on this facet rather
  // than fabricating a match (or zeroing every prior-period row out).
  const prevList = (prevCalls ?? []).filter((c) => {
    const matchesMember = member === ALL_MEMBERS || c.closer_name === member;
    const source = String((c as Record<string, unknown>).source_platform ?? "").trim();
    return (
      matchesMember &&
      (platformFilter === "__webinar__" ||
        platformMatches(source, platformFilter as (typeof SOCIAL_PLATFORMS)[number] | "all"))
    );
  });
  const prevCallsBooked = prevList.length;
  const prevCallsShowed = prevList.filter((c) => c.showed).length;
  const prevCallsOffers = prevList.filter((c) => c.offer_made).length;
  const prevCallsClosed = prevList.filter((c) => c.closed || c.status === "closed").length;
  const prevDqCount = prevList.filter(
    (c) => normalizeCloserDisposition(c.status, c.closed, c.offer_made) === "not_qualified",
  ).length;
  const prevDepositCount = prevList.filter((c) => (c.deposit_cents ?? 0) > 0).length;
  const prevSetterRows = prevSetterAgg ?? [];
  const prevSetBooked = prevSetterRows.reduce((s, r) => s + (r.calls_on_calendar ?? 0), 0);
  const prevSetShowed = prevSetterRows.reduce((s, r) => s + (r.live_calls ?? 0), 0);
  const prevSetClosed = prevSetterRows.reduce((s, r) => s + (r.closes ?? 0), 0);
  // Remediation (metric-dictionary audit): same currency-normalization as
  // the current-period cash/revenue totals above, applied to the prior
  // period so the delta comparison isn't itself mixing raw cents.
  const prevFxPairs = useMemo(() => {
    const dedupe = new Map<string, { currency: string; date: string }>();
    for (const p of [
      ...collectFxPairs(
        prevList,
        (c) => c.original_currency,
        (c) => c.scheduled_for?.slice(0, 10),
      ),
      ...collectFxPairs(
        prevSetterRows,
        (r) => r.original_currency,
        (r) => r.activity_date,
      ),
    ]) {
      dedupe.set(`${p.currency}|${p.date}`, p);
    }
    return Array.from(dedupe.values());
  }, [prevList, prevSetterRows]);
  const { data: prevFxResult } = useQuery({
    queryKey: ["closer-fx-prev", prevFxPairs.map((p) => `${p.currency}|${p.date}`).join(",")],
    enabled: prevFxPairs.length > 0,
    staleTime: 1000 * 60 * 60,
    queryFn: () => getFxFn({ data: { pairs: prevFxPairs } }),
  });
  const prevFxRates = prevFxResult?.rates ?? {};
  const prevCallsCash = sumNormalizedCents(
    prevList,
    (c) => c.cash_collected_cents,
    (c) => c.original_currency,
    (c) => c.scheduled_for?.slice(0, 10),
    prevFxRates,
  ).usdCents;
  const prevCallsRev = sumNormalizedCents(
    prevList,
    (c) => c.contract_value_cents,
    (c) => c.original_currency,
    (c) => c.scheduled_for?.slice(0, 10),
    prevFxRates,
  ).usdCents;
  const prevSetCash = sumNormalizedCents(
    prevSetterRows,
    (r) => r.cash_collected_cents,
    (r) => r.original_currency,
    (r) => r.activity_date,
    prevFxRates,
  ).usdCents;
  const prevSetRev = sumNormalizedCents(
    prevSetterRows,
    (r) => r.total_revenue_cents,
    (r) => r.original_currency,
    (r) => r.activity_date,
    prevFxRates,
  ).usdCents;
  const prevOnCalendar = useDayLogs ? Math.max(prevCallsBooked, prevSetBooked) : prevCallsBooked;
  const prevShowed = useDayLogs ? Math.max(prevCallsShowed, prevSetShowed) : prevCallsShowed;
  const prevOffers = prevCallsOffers;
  const prevClosed = useDayLogs ? Math.max(prevCallsClosed, prevSetClosed) : prevCallsClosed;
  const prevCashCents = useDayLogs ? Math.max(prevCallsCash, prevSetCash) : prevCallsCash;
  const prevRevCents = useDayLogs ? Math.max(prevCallsRev, prevSetRev) : prevCallsRev;
  const prevAvgCashPerBooked = prevOnCalendar ? prevCashCents / prevOnCalendar : 0;
  const prevAvgCashPerShowed = prevShowed ? prevCashCents / prevShowed : 0;
  const prevAvgCashPerClosed = prevClosed ? prevCashCents / prevClosed : 0;

  // Real day-bucketed series for the hero stats + featured MetricCard row, merging
  // per-call data with setter/dialer day-logs by daily max (mirrors the totals above).
  const callsSeries = useMemo(
    () =>
      dailySeries(list, range.from, range.to, (c) => c.scheduled_for, {
        booked: () => 1,
        showed: (c) => (c.showed ? 1 : 0),
        closed: (c) => (c.closed || c.status === "closed" ? 1 : 0),
        offers: (c) => (c.offer_made ? 1 : 0),
        cash: (c) => c.cash_collected_cents ?? 0,
        revenue: (c) => c.contract_value_cents ?? 0,
        deposits: (c) => ((c.deposit_cents ?? 0) > 0 ? 1 : 0),
      }),
    [list, range.from, range.to],
  );
  const setterSeries = useMemo(
    () =>
      dailySeries(setterAgg ?? [], range.from, range.to, (r) => r.activity_date, {
        booked: (r) => r.calls_on_calendar ?? 0,
        showed: (r) => r.live_calls ?? 0,
        closed: (r) => r.closes ?? 0,
        offers: () => 0,
        cash: (r) => r.cash_collected_cents ?? 0,
        revenue: (r) => r.total_revenue_cents ?? 0,
        deposits: () => 0,
      }),
    [setterAgg, range.from, range.to],
  );
  // mergeBySourceTotal (not mergeMax): picks one winning source per metric
  // for the whole range, matching how the headline KPI totals above
  // (onCalendar/showed/closes/cashCents/revCents) are computed — each is
  // Math.max(callsTotal, setterTotal). A per-day max (mergeMax) can pick a
  // different "winning" source on different days within the same range,
  // which makes the chart's implied sum disagree with that headline number
  // even though both claim to represent the same metric.
  const heroSeries = useDayLogs
    ? mergeBySourceTotal(callsSeries, setterSeries, [
        "booked",
        "showed",
        "closed",
        "cash",
        "revenue",
      ])
    : callsSeries;

  // Objection frequency (org-wide in range, ignores member filter). Mechanism
  // is keyword-inferred (content-mechanisms.ts scoreText/pickTop), never
  // stored ground truth — the instrument always labels it "(inferred)".
  // Raw exact-string buckets — zero normalization ("price," "too expensive,"
  // and "can't afford it" are 3 separate rows), fed to the AI clustering pass
  // below. Kept as its own memo (not inlined in objectionEntries) since the
  // clustering query needs the distinct raw texts as its key.
  const rawObjectionCounts = useMemo(() => {
    const counts = new Map<string, { total: number; resolved: number }>();
    for (const o of objections ?? []) {
      const key = String(o.objection).trim().toLowerCase();
      if (!key) continue;
      const cur = counts.get(key) ?? { total: 0, resolved: 0 };
      cur.total += 1;
      if (o.resolved) cur.resolved += 1;
      counts.set(key, cur);
    }
    return Array.from(counts.entries()).map(([key, v]) => ({
      key,
      total: v.total,
      resolved: v.resolved,
    }));
  }, [objections]);
  const rawPrevObjectionCounts = useMemo(() => {
    const prevCounts = new Map<string, number>();
    for (const o of prevObjections ?? []) {
      const key = String(o.objection).trim().toLowerCase();
      if (key) prevCounts.set(key, (prevCounts.get(key) ?? 0) + 1);
    }
    return prevCounts;
  }, [prevObjections]);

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
    queryKey: ["objection-clusters", orgId, distinctObjectionTexts],
    enabled: !!orgId && !devBypass && rawObjectionCounts.length > 0,
    queryFn: () =>
      clusterObjections({
        data: { rawCounts: rawObjectionCounts.map((r) => ({ text: r.key, count: r.total })) },
      }),
  });

  // AI-clustered canonical buckets (Part 2, item 4) — falls back to today's
  // exact-string bucketing whenever clustering hasn't resolved yet or the AI
  // gateway isn't configured (applyObjectionClusters returns raw 1:1 on null).
  const objectionEntries = useMemo<ObjectionEntry[]>(() => {
    if (devBypass) {
      return mockCallObjectionStats().map((o) => ({
        key: o.objection.toLowerCase(),
        label: o.objection,
        count: o.count,
        resolvedPct: o.resolved_pct,
        mechanism: pickTop(scoreText(o.objection)),
      }));
    }
    const grouped = applyObjectionClusters(
      rawObjectionCounts,
      rawPrevObjectionCounts,
      objectionClusterData?.clusters,
    );
    return grouped
      .map((g) => ({
        key: g.key,
        label: g.label.length > 28 ? g.label.slice(0, 28) + "…" : g.label,
        count: g.total,
        resolvedPct: g.total ? Math.round((g.resolved / g.total) * 100) : 0,
        prevCount: g.prevTotal,
        mechanism: pickTop(scoreText(g.label)),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  }, [rawObjectionCounts, rawPrevObjectionCounts, objectionClusterData, devBypass]);

  // Per-closer scorecard — derives naturally from `calls`, which is already mocked under devBypass.
  const scorecard = useMemo(() => {
    const byName = new Map<string, typeof list>();
    for (const c of calls ?? []) {
      if (!c.closer_name) continue;
      const arr = byName.get(c.closer_name) ?? [];
      arr.push(c);
      byName.set(c.closer_name, arr);
    }
    return Array.from(byName.entries())
      .map(([name, rows]) => {
        const _booked = rows.length;
        const _showed = rows.filter((r) => r.showed).length;
        const _offers = rows.filter((r) => r.offer_made).length;
        const _closes = rows.filter((r) => r.closed || r.status === "closed").length;
        const _cash = rows.reduce((s, r) => s + (r.cash_collected_cents ?? 0), 0);
        return {
          name,
          booked: _booked,
          showed: _showed,
          closes: _closes,
          showRate: _booked ? (_showed / _booked) * 100 : null,
          closeRate: _showed ? (_closes / _showed) * 100 : null,
          offerToClose: _offers ? (_closes / _offers) * 100 : null,
          cash: _cash,
          avgDeal: _closes ? _cash / _closes : 0,
        };
      })
      .sort((a, b) => b.cash - a.cash);
  }, [calls, devBypass]);

  // Closer Scorecard radar — six axes covering the full closer funnel, not
  // just show/qual/offer/close. Three of these (Close Rate, Offer → Close
  // Rate) are already real 0-100 percentages by construction, same as the
  // Setter Scorecard's own rate axes. The other three (Cash Collected,
  // Revenue Generated, Calls on Calendar, # of Closes) are dollars/counts on
  // completely different scales, so — exactly like the Setter Scorecard
  // scales its own `Sets` axis relative to the top performer
  // (src/components/activity-module.tsx) — each is normalized to the top
  // closer in range rather than plotted as a raw number next to a
  // percentage. `raw` carries the real, unnormalized value per axis/closer
  // (real dollars, real counts) for the tooltip — the radar's own plotted
  // numbers are never shown to the user as-is for these four axes.
  const closerRadar = useMemo(() => {
    const byName = new Map<string, typeof list>();
    for (const c of calls ?? []) {
      if (!c.closer_name) continue;
      const arr = byName.get(c.closer_name) ?? [];
      arr.push(c);
      byName.set(c.closer_name, arr);
    }
    // Closers with zero booked calls in range are dropped entirely rather
    // than plotted as a flat 0% shape — a real closer with no activity this
    // period isn't the same as a closer who scored 0 on every axis, and the
    // radar can't visually distinguish "no data" from "measured zero."
    const people = Array.from(byName.entries())
      .filter(([, rows]) => rows.length > 0)
      .map(([name, rows]) => {
        const booked = rows.length;
        const showed = rows.filter((r) => r.showed).length;
        const offers = rows.filter((r) => r.offer_made).length;
        const closes = rows.filter((r) => r.closed || r.status === "closed").length;
        const cashCents = rows.reduce((s, r) => s + (r.cash_collected_cents ?? 0), 0);
        const revenueCents = rows.reduce((s, r) => s + (r.contract_value_cents ?? 0), 0);
        return {
          name,
          booked,
          closes,
          cashCents,
          revenueCents,
          closeRate: showed ? Math.round((closes / showed) * 100) : 0,
          offerToCloseRate: offers ? Math.round((closes / offers) * 100) : 0,
        };
      });

    const maxBooked = Math.max(1, ...people.map((p) => p.booked));
    const maxCloses = Math.max(1, ...people.map((p) => p.closes));
    const maxCash = Math.max(1, ...people.map((p) => p.cashCents));
    const maxRevenue = Math.max(1, ...people.map((p) => p.revenueCents));

    const axes = [
      "Close Rate",
      "Cash Collected",
      "Revenue Generated",
      "Offer → Close Rate",
      "Calls on Calendar",
      "# of Closes",
    ] as const;

    const normalized = people.map((p) => ({
      name: p.name,
      "Close Rate": p.closeRate,
      "Cash Collected": Math.round((p.cashCents / maxCash) * 100),
      "Revenue Generated": Math.round((p.revenueCents / maxRevenue) * 100),
      "Offer → Close Rate": p.offerToCloseRate,
      "Calls on Calendar": Math.round((p.booked / maxBooked) * 100),
      "# of Closes": Math.round((p.closes / maxCloses) * 100),
    }));

    const raw: Record<(typeof axes)[number], Record<string, string>> = {
      "Close Rate": {},
      "Cash Collected": {},
      "Revenue Generated": {},
      "Offer → Close Rate": {},
      "Calls on Calendar": {},
      "# of Closes": {},
    };
    for (const p of people) {
      raw["Close Rate"][p.name] = `${p.closeRate}%`;
      raw["Cash Collected"][p.name] = `$${Math.round(p.cashCents / 100).toLocaleString()}`;
      raw["Revenue Generated"][p.name] = `$${Math.round(p.revenueCents / 100).toLocaleString()}`;
      raw["Offer → Close Rate"][p.name] = `${p.offerToCloseRate}%`;
      raw["Calls on Calendar"][p.name] = `${p.booked}`;
      raw["# of Closes"][p.name] = `${p.closes}`;
    }

    const rows = axes.map((axis) => {
      const row: Record<string, number | string> = { axis };
      for (const p of normalized) row[p.name] = p[axis];
      return row;
    });
    return { rows, names: people.map((p) => p.name), raw };
  }, [calls]);

  // Custom tooltip for the radar: Recharts would otherwise show the
  // normalized 0-100 plotted value, which is meaningless for the
  // dollar/count axes — this looks up the real value from `closerRadar.raw`
  // instead, e.g. "Cash Collected: $18,500".
  const ClosingRadarTooltip = ({
    active,
    payload,
    label,
  }: {
    active?: boolean;
    payload?: Array<{ name?: string; color?: string; value?: number | string }>;
    label?: string;
  }) => {
    if (!active || !payload || payload.length === 0) return null;
    return (
      <div className="rounded-md border border-border bg-popover px-3 py-2 text-xs shadow-md">
        <div className="mb-1 font-semibold text-foreground">{label}</div>
        <div className="space-y-0.5">
          {payload.map((entry) => (
            <div key={entry.name} className="flex items-center gap-1.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: entry.color }} />
              <span className="text-muted-foreground">{entry.name}:</span>
              <span className="font-medium tabular-nums text-foreground">
                {(label &&
                  entry.name &&
                  closerRadar.raw[label as keyof typeof closerRadar.raw]?.[entry.name]) ??
                  entry.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // Closer x weekday call-volume heatmap — derives naturally from `calls`/`scorecard`.
  // Confirmed real bug (Sales Tracking Part 2): row *labels* previously came
  // from unfiltered `scorecard` while the per-cell *data* already correctly
  // iterated the member-filtered `list` — selecting one rep still showed 6
  // rows with 5 of them silently zeroed instead of just that rep's row.
  // Deriving labels from names actually present in `list` fixes both at once
  // (a no-op when `member === ALL_MEMBERS`, since `list` then equals every
  // call and the existing scorecard ranking order is preserved).
  const activityHeatmap = useMemo(() => {
    const namesInFilteredList = new Set(
      list.map((c) => c.closer_name).filter((n): n is string => !!n),
    );
    const names = scorecard
      .map((s) => s.name)
      .filter((n) => namesInFilteredList.has(n))
      .slice(0, 6);
    const cols = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const data = names.map((name) => {
      const row = new Array(7).fill(0);
      for (const c of list) {
        if (c.closer_name !== name || !c.scheduled_for) continue;
        const day = (new Date(c.scheduled_for).getDay() + 6) % 7; // Mon=0..Sun=6
        row[day] += 1;
      }
      return row;
    });
    return { rows: names, cols, data };
  }, [scorecard, list, devBypass]);

  // Time-to-close trend
  const ttcTrend = useMemo(() => {
    const byDay = new Map<string, number[]>();
    for (const c of list) {
      if (!c.time_to_close_seconds || !c.scheduled_for) continue;
      const day = c.scheduled_for.slice(0, 10);
      const arr = byDay.get(day) ?? [];
      arr.push(c.time_to_close_seconds / 60); // minutes
      byDay.set(day, arr);
    }
    return Array.from(byDay.entries())
      .map(([date, mins]) => ({
        date,
        avgMin: Math.round(mins.reduce((s, x) => s + x, 0) / mins.length),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [list]);

  // Follow-up pipeline (calls flagged as follow_up across whole range).
  // requestedFollowUpDate() is the single source of truth for "when is this
  // follow-up actually due" everywhere below (sorting, overdue/active
  // split, the per-row chip) — the requested_followup_at a closer enters on
  // the EOD's Follow-Up Details step when available, falling back to the
  // original call's scheduled_for only for follow-up records logged before
  // that field existed (never substituting one for the other when both are
  // known).
  const requestedFollowUpDate = (c: {
    requested_followup_at?: string | null;
    scheduled_for: string | null;
  }) => c.requested_followup_at ?? c.scheduled_for;
  const followUps = useMemo(
    () =>
      [...list]
        .filter((c) => c.status === "follow_up")
        .sort((a, b) => {
          const da = requestedFollowUpDate(a);
          const db = requestedFollowUpDate(b);
          if (!da && !db) return 0;
          if (!da) return 1;
          if (!db) return -1;
          return new Date(da).getTime() - new Date(db).getTime();
        }),
    [list],
  );
  // Overdue = the requested follow-up date has already passed (spec
  // section 7) — not a fixed "7+ days since the original call" heuristic
  // anymore, since that was only ever a proxy for a real target date this
  // schema didn't have yet.
  const overdueFollowUps = useMemo(
    () =>
      followUps.filter((c) => {
        const due = requestedFollowUpDate(c);
        return !!due && new Date(due).getTime() < Date.now();
      }),
    [followUps],
  );
  const activeFollowUpsCount = followUps.length - overdueFollowUps.length;
  // Deals expected to close — offer made or in follow-up, with a real
  // scheduled date landing inside the page's selected date range. Not a
  // fabricated forecast: only counts calls with an actual scheduled_for
  // timestamp. Was hardcoded to "now + 7 days" regardless of the selected
  // range (label always said "This Week" even when the range changed) —
  // now genuinely scoped to range.from/range.to, matching every other
  // metric on this page.
  const dealsExpectedToClose = useMemo(() => {
    const from = new Date(`${range.from}T00:00:00`).getTime();
    const to = new Date(`${range.to}T23:59:59`).getTime();
    return list.filter((c) => {
      if (!["offer_made", "follow_up", "booked"].includes(c.status)) return false;
      if (!c.scheduled_for) return false;
      const t = new Date(c.scheduled_for).getTime();
      return t >= from && t <= to;
    });
  }, [list, range.from, range.to]);
  // No-show recovery (mirrors the Dialer appointment-quality logic) — scoped
  // to this closer's own calls.
  const noShowRecovery = useMemo(() => {
    const noShows = list.filter((c) => c.status === "no_show");
    const followUpFor = (c: (typeof list)[number]) =>
      list.find((c2) => c2.recovered_from_call_id === c.id);
    // "Rebooked" = a follow-up call was logged against this no-show at all
    // (whether or not it went on to show). "Recovered" is the stricter,
    // brief-exact definition — the rebooking itself subsequently showed —
    // since a rebooked call can still no-show again. Kept distinct so
    // "Recovered Show Rate" never double-counts a rebooking that didn't show.
    const rebooked = noShows.filter((c) => !!followUpFor(c));
    const recovered = noShows.filter((c) => !!followUpFor(c)?.showed);
    const recoveredClosed = recovered.filter((c) => !!followUpFor(c)?.closed);
    return {
      noShowCount: noShows.length,
      rebookedCount: rebooked.length,
      recoveredShowRate: noShows.length ? (recovered.length / noShows.length) * 100 : null,
      recoveredCloseRate: recovered.length
        ? (recoveredClosed.length / recovered.length) * 100
        : null,
      // Row sets for the drilldowns below — same filters as the rates above,
      // so the card and its drilldown can never disagree.
      noShows,
      rebooked,
      recovered,
      recoveredClosed,
    };
  }, [list]);

  const autoIngest = useServerFn(autoIngestCallSignalFn);
  const captureCallLifecycle = useServerFn(captureCallLifecycleEventsFn);
  const syncBoardStage = useServerFn(syncLeadStageFromCall);
  const create = useMutation({
    mutationFn: async (f: FormData) => {
      const status = f.get("status") as
        | "booked"
        | "showed"
        | "no_show"
        | "offer_made"
        | "closed"
        | "disqualified"
        | "follow_up"
        | "rescheduled";
      const closed = status === "closed";
      const mutationAt = new Date().toISOString();
      const closerName = String(f.get("closer_name") || "") || null;
      // Remediation (metric-dictionary audit, Task 4 — canonical Closer
      // identity): calls.closer_id is a real uuid column, read by Team,
      // Attribution, Team Calendars, Mentee Renewal lifecycle evidence, and
      // dispatch routing — but no write path anywhere ever set it (confirmed
      // by repo-wide search), so it has been permanently null for every real
      // call. team_members.user_id is the real, deterministic link between
      // the picked closer_name and their auth identity (same bridge used for
      // the Speed-to-Lead Targets fix) — resolved here so closer_id starts
      // being populated for every NEW call going forward, without touching
      // historical name-only rows (never backfilled/guessed).
      let closerId: string | null = null;
      if (closerName) {
        const { data: teamMember } = await supabase
          .from("team_members" as never)
          .select("user_id")
          .eq("org_id", orgId!)
          .eq("role", "closer")
          .eq("name", closerName)
          .maybeSingle();
        closerId = (teamMember as { user_id: string | null } | null)?.user_id ?? null;
      }
      // Who set it: a DM setter or dialer from the roster, or nobody (the
      // lead booked themselves). Their payments are credited from this.
      const setBy = String(f.get("set_by") || "");
      const setterMember =
        setBy && setBy !== SELF_BOOKED ? rosterForm.all.find((r) => r.id === setBy) : undefined;
      const payload = {
        org_id: orgId!,
        lead_id: (f.get("lead_id") as string) || null,
        closer_name: closerName,
        closer_id: closerId,
        setter_member_id: setterMember?.id ?? null,
        self_booked: setBy === SELF_BOOKED,
        ...(setterMember?.user_id ? { setter_id: setterMember.user_id } : {}),
        lead_email: String(f.get("lead_email") || "") || null,
        status,
        scheduled_for: f.get("date_of_call")
          ? new Date(String(f.get("date_of_call"))).toISOString()
          : null,
        showed: f.get("showed") === "on",
        showed_at: f.get("showed") === "on" ? mutationAt : null,
        offer_made: f.get("offer_made") === "on",
        offer_at: f.get("offer_made") === "on" ? mutationAt : null,
        closed,
        contract_value_cents: Math.round(Number(f.get("total_revenue") || 0) * 100),
        cash_collected_cents: Math.round(Number(f.get("cash_collected") || 0) * 100),
        deposit_cents: Math.round(Number(f.get("deposit") || 0) * 100),
        call_summary: String(f.get("summary") || "") || null,
        recording_url: String(f.get("recording_url") || "") || null,
        time_to_close_seconds:
          Number(f.get("ttc_min") || 0) > 0 ? Math.round(Number(f.get("ttc_min")) * 60) : null,
        key_moment: String(f.get("key_moment") || "") || null,
        disposition: (f.get("disposition") as string) || null,
        duration_seconds:
          Number(f.get("duration_min") || 0) > 0
            ? Math.round(Number(f.get("duration_min")) * 60)
            : null,
        talk_seconds:
          Number(f.get("talk_min") || 0) > 0 ? Math.round(Number(f.get("talk_min")) * 60) : null,
        cancelled: f.get("cancelled") === "on",
        // Remediation (metric-dictionary audit, SALE-0394): explicit closer
        // intent, not inferred from deposit_cents/contract_value_cents.
        payment_plan: f.get("payment_plan") === "on",
      };
      const { data: callRow, error } = await supabase
        .from("calls")
        // setter_member_id / self_booked are ahead of the generated types
        .insert(payload as never)
        .select("id")
        .single<{ id: string }>();
      if (error) throw error;
      if (callRow?.id) {
        await captureCallLifecycle({ data: { callId: callRow.id } });
        // Put the lead in the CRM board stage its Lead Status maps to. Never
        // allowed to fail the submission — the call is saved either way, and
        // a card in the wrong column is recoverable by dragging it.
        try {
          await syncBoardStage({ data: { callId: callRow.id } });
        } catch {
          /* board placement is best-effort */
        }
      }
      // No-show recovery — this call recovers an earlier no-show for the same
      // lead. Back-links the new call to the most recent no_show call for
      // that lead rather than requiring the closer to hunt down and re-open
      // the old row themselves.
      if (f.get("recovered_no_show") === "on" && payload.lead_id && callRow?.id) {
        const { data: priorNoShow } = await supabase
          .from("calls")
          .select("id")
          .eq("org_id", orgId!)
          .eq("lead_id", payload.lead_id)
          .eq("status", "no_show")
          .neq("id", callRow.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (priorNoShow?.id) {
          await supabase
            .from("calls")
            .update({ recovered_from_call_id: priorNoShow.id })
            .eq("id", callRow.id);
        }
      }
      // Objections — comma-separated, written to call_objections table.
      // call_stage/category apply to the whole batch logged with this call —
      // per-objection stage/category would need a multi-row sub-form, out of
      // scope here; one call almost always centers on one main objection
      // moment anyway.
      const objRaw = String(f.get("objections") || "");
      const parts = objRaw
        .split(/[,;\n|]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length && callRow) {
        const objectionStage = (f.get("objection_stage") as string) || null;
        const objectionCategory = (f.get("objection_category") as string) || null;
        await supabase.from("call_objections").insert(
          parts.map((p) => ({
            org_id: orgId!,
            call_id: callRow.id,
            objection: p,
            resolved: closed,
            call_stage: objectionStage,
            category: objectionCategory,
          })),
        );
      }

      // 2.8 — screen the call summary for limiting beliefs/objections automatically,
      // same extraction the manual-paste flow on Content Signals uses. Best-effort:
      // never block "call logged" if AI screening fails or isn't configured.
      if (payload.call_summary && !devBypass) {
        autoIngest({
          data: {
            call_id: callRow?.id ?? null,
            closer_name: payload.closer_name || "Unknown",
            call_date: payload.scheduled_for ? payload.scheduled_for.slice(0, 10) : undefined,
            call_summary: payload.call_summary,
            lead_id: payload.lead_id,
          },
        }).catch((e) => console.warn("Auto setter-signal screening failed", e));
      }
    },
    onSuccess: () => {
      toast.success("Call logged");
      qc.invalidateQueries({ queryKey: ["calls"] });
      qc.invalidateQueries({ queryKey: ["call-objections"] });
      setOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  return {
    org,
    orgId,
    devBypass,
    rosterForm,
    commissions,
    closerPayout,
    demoMode,
    qc,
    getPerm,
    canLogCall,
    fmtMoney,
    closerMetrics,
    open,
    setOpen,
    selected,
    setSelected,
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
    webinarFilter,
    setWebinarFilter,
    webinars,
    paidWebinars,
    organicWebinars,
    unclassifiedWebinars,
    webinarsById,
    lbMetric,
    setLbMetric,
    lbOverride,
    setLbOverride,
    lbRange,
    calls,
    targetAnchor,
    targetWindowStart,
    repKpiTargetsRaw,
    targetCallRows,
    currentCloserTargets,
    memberTargetCards,
    lbCalls,
    lbPeople,
    setterAgg,
    prevRange,
    volume,
    prevVolume,
    prevCalls,
    prevSetterAgg,
    objections,
    prevObjections,
    faqVideosRaw,
    faqVideos,
    leadList,
    webinarLinkDb,
    callWebinarLinks,
    callWebinarById,
    list,
    callsPage,
    setCallsPage,
    callsPageCount,
    pagedCalls,
    callsTotal,
    callsPageSize,
    scorecardTablePage,
    setScorecardTablePage,
    scorecardTablePageCount,
    pagedScorecardCalls,
    scorecardTableTotal,
    callsBooked,
    callsShowed,
    callsOffers,
    callsClosed,
    setterRows,
    setBooked,
    setShowed,
    setClosed,
    setDowns,
    getFxFn,
    currFxPairs,
    currFxResult,
    currFxRates,
    callsCashSum,
    callsRevSum,
    setCashSum,
    setRevSum,
    callsCash,
    callsRev,
    setCash,
    setRev,
    moneyFxIncomplete,
    useDayLogs,
    onCalendar,
    showed,
    offers,
    closes,
    downsells,
    cashCents,
    revCents,
    depositCount,
    depositAmountCents,
    paymentPlanCount,
    pif,
    depositConversionPct,
    averageDepositPct,
    dispositionMix,
    dqCount,
    manualDispositionMix,
    callDurations,
    callTalkSeconds,
    avgCallDurationSeconds,
    avgTalkSeconds,
    talkListenPairs,
    avgTalkListenRatioPct,
    listCallIds,
    linkCalls,
    callPayments,
    orgHasLinkedPayments,
    paymentQualityStats,
    coachingReviewCount,
    channelSources,
    closerLifecyclePath,
    revenueSourceMix,
    avgCashPerBooked,
    avgCashPerShowed,
    avgCashPerClosed,
    prevList,
    prevCallsBooked,
    prevCallsShowed,
    prevCallsOffers,
    prevCallsClosed,
    prevDqCount,
    prevDepositCount,
    prevSetterRows,
    prevSetBooked,
    prevSetShowed,
    prevSetClosed,
    prevFxPairs,
    prevFxResult,
    prevFxRates,
    prevCallsCash,
    prevCallsRev,
    prevSetCash,
    prevSetRev,
    prevOnCalendar,
    prevShowed,
    prevOffers,
    prevClosed,
    prevCashCents,
    prevRevCents,
    prevAvgCashPerBooked,
    prevAvgCashPerShowed,
    prevAvgCashPerClosed,
    callsSeries,
    setterSeries,
    heroSeries,
    rawObjectionCounts,
    rawPrevObjectionCounts,
    clusterObjections,
    distinctObjectionTexts,
    objectionClusterData,
    objectionEntries,
    scorecard,
    closerRadar,
    ClosingRadarTooltip,
    activityHeatmap,
    ttcTrend,
    requestedFollowUpDate,
    followUps,
    overdueFollowUps,
    activeFollowUpsCount,
    dealsExpectedToClose,
    noShowRecovery,
    autoIngest,
    captureCallLifecycle,
    syncBoardStage,
    create,
  };
}

export type CloserPageState = ReturnType<typeof useCloserPage>;
