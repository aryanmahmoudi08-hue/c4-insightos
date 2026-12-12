import { dealClassification, ticketTierFromDeal } from "@/lib/payments-ledger";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { mockDashboardStats, mockPeriodRows } from "@/lib/dev-mock-data";
import { useDisplayTimezone } from "@/hooks/use-display-timezone";
import { periodBoardFn } from "@/lib/period-leaderboard.functions";
import { buildPeriodBoard, type PeriodGrain, type PeriodMetricKey } from "@/lib/period-leaderboard";
import { useDemoMode } from "@/hooks/use-demo-mode";
import { buildDemoCoreDataset, buildDemoAttributionDataset } from "@/lib/demo-fixtures";
import { useDateRange } from "@/hooks/use-date-range";
import { useNavigate } from "@tanstack/react-router";
import { useWebinars } from "@/hooks/use-webinars";
import { ALL_WEBINARS_FILTER, type WebinarFilterValue } from "@/lib/webinar-filter";
import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMoney } from "@/hooks/use-money";
import { type MoneyPoint } from "@/components/money-instrument";
import { type DetailColumn } from "@/components/metric-detail-panel";
import {
  deriveCap,
  deriveWorking,
  type FunnelStage as DerivedFunnelStage,
} from "@/lib/funnel-derivation";
import {
  buildAttributionPathsForModel,
  aggregateCashByContent,
  aggregateCashByPlatform,
  ATTRIBUTION_MODEL_LABELS,
  ATTRIBUTION_MODELS,
} from "@/lib/content-attribution";
import type { AttributionModel, CanonicalLifecycleAttributionPath } from "@/lib/acquisition";
import {
  getWorkspaceSettingsFn,
  DEFAULT_WORKSPACE_SETTINGS,
} from "@/lib/workspace-settings.functions";
import { fetchRepKpiTargets } from "@/lib/rep-kpi-targets";
import { currentTargetsAsOf, computeTargetProgress } from "@/lib/kpi-targets";
import { formatRangeLabel } from "@/lib/trend";
import { computeDisqualified } from "@/lib/disqualification";
import { sumNormalizedCents, usdCentsForRow as usdCentsFor } from "@/lib/currency";
import { getHistoricalFxRatesFn } from "@/lib/fx.functions";
import { getOrganicViewsFn } from "@/lib/content-dash.functions";
import { fetchFxRates } from "@/hooks/use-fx-rates";
import { type SpectrumPosition } from "@/lib/spectrum";
import type { DateRange } from "@/components/date-range-picker";
import { type SocialPlatform, normalizeSocialPlatform } from "@/lib/social-platform";
import { type AcquisitionSource } from "@/lib/acquisition-source";
import {
  pct,
  buildHubCloserMetrics,
  buildHubSetterMetrics,
  fetchPeriod,
  FUNNEL_LABELS,
  FUNNEL_SPECTRUM,
  NO_UPSTREAM,
  NOT_A_FUNNEL_STAGE_CAP,
  NOT_A_FUNNEL_STAGE_WORKING,
  buildFunnelRecordColumns,
  type HubCloserPerson,
  type HubSetterPerson,
  type FunnelRecord,
  type ActiveTierRow,
  type DashboardPeriod,
  type HubDetailSelection,
  type SourceStrength,
} from "./dashboard-shared";

/** Everything Dashboard computes before it renders, moved here unchanged. */
export function useDashboard() {
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const { devBypass } = useAuth();
  const { demoMode } = useDemoMode();
  const { range } = useDateRange();
  const navigate = useNavigate();
  const money = useMoney();
  // Currency-mixing remediation: one bound reference, reused everywhere on
  // this page that needs to normalize calls/setter_activity cash fields
  // before summing (docs/ascendos-currency-mixing-audit.md).
  const fxFn = useServerFn(getHistoricalFxRatesFn);
  // Total Views from the Content Command Center's channels (Windsor.ai) when
  // the workspace has connected it; the card falls back to logged
  // content_metrics otherwise. Off in mock data / dev bypass so a real figure
  // never sits beside fixture numbers.
  const organicViewsFn = useServerFn(getOrganicViewsFn);

  // Best periods: every month/week/day of the workspace's history, ranked by
  // a picked metric. One load covers every grain and metric, so switching
  // them is instant. Days are the display timezone's days.
  const { timezone } = useDisplayTimezone();
  const [periodGrain, setPeriodGrain] = useState<PeriodGrain>("month");
  const [periodMetric, setPeriodMetric] = useState<PeriodMetricKey>("cash");
  const periodBoardServer = useServerFn(periodBoardFn);
  const { data: periodBoard, isError: periodBoardError } = useQuery({
    queryKey: ["hub-period-board", orgId, timezone, devBypass, demoMode],
    enabled: !!orgId || devBypass,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (devBypass) return buildPeriodBoard(mockPeriodRows(), timezone, {});
      if (demoMode) {
        const demo = buildDemoCoreDataset();
        return buildPeriodBoard(
          {
            payments: demo.payments.map((p) => ({
              amount_cents: p.amount_cents,
              collected_at: p.collected_at,
            })),
            leads: demo.leads.map((l) => ({ created_at: l.created_at })),
            calls: demo.calls.map((c) => ({
              created_at: c.created_at,
              showed: c.showed,
              closed: c.closed,
              cash_collected_cents: c.cash_collected_cents,
              contract_value_cents: c.contract_value_cents,
            })),
            setter: demo.setterActivity.map((a) => ({
              activity_date: a.activity_date,
              cash_collected_cents: a.cash_collected_cents,
              calls_on_calendar: a.calls_on_calendar ?? null,
              sets: a.sets,
              live_calls: a.live_calls ?? null,
              closes: a.closes,
              dials: a.dials ?? null,
            })),
          },
          timezone,
          {},
        );
      }
      return periodBoardServer({ data: { timeZone: timezone } });
    },
  });
  const { data: contentViews } = useQuery({
    queryKey: ["hub-organic-views", orgId, range.from, range.to],
    enabled: !!orgId && !devBypass && !demoMode,
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () => organicViewsFn({ data: { from: range.from, to: range.to } }),
  });
  const [socialPlatform, setSocialPlatform] = useState<SocialPlatform | "all">("all");
  const [acquisitionSource, setAcquisitionSource] = useState<
    AcquisitionSource | "all" | "__webinar__"
  >("all");
  const [webinarFilter, setWebinarFilter] = useState<WebinarFilterValue>(ALL_WEBINARS_FILTER);
  const { paidWebinars, organicWebinars, unclassifiedWebinars, webinarsById } = useWebinars();
  const HUB_CLOSER_METRICS = buildHubCloserMetrics(money);
  const HUB_SETTER_METRICS = buildHubSetterMetrics(money);
  const FUNNEL_RECORD_COLUMNS = buildFunnelRecordColumns(money);

  // Shape of the active-clients + plan join below.
  type ActiveTierRow = {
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

  // Active-by-tier portfolio counts (executive KPI row below). Deliberately
  // keyed only on orgId, not the page's date range — an "Active" count is a
  // current-state snapshot, not a historical figure that should shrink just
  // because the user narrows the date filter.
  const { data: activeTierCounts } = useQuery({
    queryKey: ["hub-active-tier-counts", orgId, devBypass, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass) return { low: 0, high: 0, unclassified: 0, total: 0 };
      let rows: ActiveTierRow[];
      if (demoMode) {
        const demo = buildDemoCoreDataset();
        const leadTierById = new Map(demo.leads.map((l) => [l.id, l.ticket_tier]));
        rows = demo.clients
          .filter((c) => c.status === "active")
          .map((c) => ({
            id: c.id,
            payment_plan: null,
            installments_remaining: null,
            installment_amount_cents: null,
            contract_value_cents: null,
            offer_payment_plan_id: null,
            leads: c.lead_id ? { ticket_tier: leadTierById.get(c.lead_id) ?? null } : null,
            offer_payment_plans: null,
          })) as ActiveTierRow[];
      } else {
        // Tier comes from the deal the client actually signed, not from
        // `leads.ticket_tier` — that column is the intake form's guess, made
        // before any money moved, and it disagrees with the money whenever a
        // lead upgrades or downgrades. The offer plan is joined because MRR-ness
        // is only knowable from the catalogue (see dealClassification).
        const { data, error } = await supabase
          .from("clients")
          .select(
            "id, payment_plan, installments_remaining, installment_amount_cents, contract_value_cents, offer_payment_plan_id, leads(ticket_tier), offer_payment_plans(cadence, offers(pricing_type))",
          )
          .eq("org_id", orgId!)
          .eq("status", "active");
        if (error) throw error;
        rows = (data ?? []) as ActiveTierRow[];
      }
      let low = 0;
      let high = 0;
      let unclassified = 0;
      for (const r of rows) {
        const planInput = {
          payment_plan: r.payment_plan ?? false,
          installments_remaining: r.installments_remaining ?? null,
          installment_amount_cents: r.installment_amount_cents ?? null,
          contract_value_cents: r.contract_value_cents ?? null,
        };
        const planRow = r.offer_payment_plans
          ? ({ cadence: r.offer_payment_plans.cadence } as Parameters<typeof dealClassification>[1])
          : null;
        const pricingType = r.offer_payment_plans?.offers?.pricing_type ?? null;
        // A client with no contract value and no plan has nothing to classify
        // on — count it honestly rather than defaulting it into "low".
        if (!planInput.payment_plan && (planInput.contract_value_cents ?? 0) === 0) {
          const fallback = r.leads?.ticket_tier;
          if (fallback === "low") low += 1;
          else if (fallback === "high") high += 1;
          else unclassified += 1;
          continue;
        }
        const tier = ticketTierFromDeal(
          dealClassification(planInput, planRow, pricingType),
          planInput.contract_value_cents,
        );
        if (tier === "low") low += 1;
        else high += 1;
      }
      return { low, high, unclassified, total: rows.length };
    },
  });

  // Company-wide ad spend for the selected range, from the same real
  // acquisition_spend table Webinar Analytics reads (there, per-webinar; here,
  // an unscoped org-wide sum) — never CAC/LTV/churn/margin (that's the
  // unbuilt "Money Layer"), just a real, already-existing spend total and the
  // simple revenue ÷ spend ratio. Dev bypass/demo mode have no seeded spend
  // rows, so this stays honestly "Not tracked" there rather than a fake number.
  const { data: adSpend } = useQuery({
    queryKey: ["hub-ad-spend-total", orgId, range.from, range.to, devBypass, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass || demoMode) return { spendCents: 0, hasData: false };
      const { data, error } = await supabase
        .from("acquisition_spend")
        .select("spend_amount_cents")
        .eq("org_id", orgId!)
        .gte("spend_date", range.from)
        .lte("spend_date", range.to);
      if (error) throw error;
      const rows = data ?? [];
      const spendCents = rows.reduce((sum, r) => sum + (Number(r.spend_amount_cents) || 0), 0);
      return { spendCents, hasData: rows.length > 0 };
    },
  });

  // "Ad Cash Collected" / "Ad Total Revenue" — cash/contract value from
  // closed calls whose LEAD is attributed to a paid channel (via the real
  // leads.traffic_source_id → traffic_sources.category join, same source
  // Attribution Command Center's own Paid Cash figure uses — "only counts
  // the two channels that are unambiguously ad-spend by name," same
  // rationale as there), company-wide for the selected range. Deliberately
  // a separate, narrow query rather than folded into the exec-dash query
  // above, which explicitly documents that it has no traffic_sources join
  // at that level — this adds a real one instead of faking the distinction
  // through source_platform. Dev bypass/demo mode have no seeded traffic
  // source data, so this stays honestly "Not tracked" there.
  const { data: adAttributed } = useQuery({
    queryKey: ["hub-ad-attributed-cash", orgId, range.from, range.to, devBypass, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass || demoMode) return { cashCents: 0, revenueCents: 0, hasData: false };
      const fromISO = `${range.from}T00:00:00`;
      const toISO = `${range.to}T23:59:59`;
      const [callsRes, leadsRes, sourcesRes] = await Promise.all([
        supabase
          .from("calls")
          .select(
            "lead_id, cash_collected_cents, contract_value_cents, created_at, original_currency",
          )
          .eq("org_id", orgId!)
          .eq("closed", true)
          .gte("created_at", fromISO)
          .lte("created_at", toISO),
        supabase.from("leads").select("id, traffic_source_id").eq("org_id", orgId!),
        supabase.from("traffic_sources").select("id, category").eq("org_id", orgId!),
      ]);
      if (callsRes.error) throw callsRes.error;
      if (leadsRes.error) throw leadsRes.error;
      if (sourcesRes.error) throw sourcesRes.error;
      const categoryBySourceId = new Map((sourcesRes.data ?? []).map((s) => [s.id, s.category]));
      const categoryByLeadId = new Map(
        (leadsRes.data ?? []).map((l) => [
          l.id,
          l.traffic_source_id ? (categoryBySourceId.get(l.traffic_source_id) ?? null) : null,
        ]),
      );
      const paidCalls = (callsRes.data ?? []).filter((c) => {
        const category = c.lead_id ? categoryByLeadId.get(c.lead_id) : null;
        return category === "Meta Ads" || category === "Google";
      });
      const paidFxRates = await fetchFxRates(fxFn, {
        rows: paidCalls,
        getCurrency: (c: (typeof paidCalls)[number]) => c.original_currency,
        getDate: (c: (typeof paidCalls)[number]) => c.created_at?.slice(0, 10),
      });
      const paidCashSum = sumNormalizedCents(
        paidCalls,
        (c) => c.cash_collected_cents,
        (c) => c.original_currency,
        (c) => c.created_at?.slice(0, 10),
        paidFxRates,
      );
      const paidRevenueSum = sumNormalizedCents(
        paidCalls,
        (c) => c.contract_value_cents,
        (c) => c.original_currency,
        (c) => c.created_at?.slice(0, 10),
        paidFxRates,
      );
      return {
        cashCents: paidCashSum.usdCents,
        revenueCents: paidRevenueSum.usdCents,
        hasData: (leadsRes.data ?? []).some((l) => l.traffic_source_id),
        fxIncomplete: !paidCashSum.isComplete || !paidRevenueSum.isComplete,
      };
    },
  });

  const {
    data: stats,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: [
      "exec-dash",
      orgId,
      range.from,
      range.to,
      devBypass,
      demoMode,
      socialPlatform,
      acquisitionSource,
      acquisitionSource === "__webinar__" ? JSON.stringify(webinarFilter) : null,
    ],
    enabled: !!orgId,
    queryFn: async () => {
      // Dev bypass has no real Supabase session, so every query below would come back
      // RLS-empty — skip the round trips and hand back a populated mock dashboard.
      if (devBypass) return mockDashboardStats(range.from, range.to);

      const fromISO = `${range.from}T00:00:00`;
      const toISO = `${range.to}T23:59:59`;

      // Previous period of same length for WoW deltas
      const days = Math.max(
        1,
        Math.round((new Date(range.to).getTime() - new Date(range.from).getTime()) / 86400e3) + 1,
      );
      const prevTo = new Date(new Date(range.from).getTime() - 86400e3).toISOString().slice(0, 10);
      const prevFrom = new Date(new Date(range.from).getTime() - days * 86400e3)
        .toISOString()
        .slice(0, 10);

      // Current month pace data
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      const daysInMonth = monthEnd.getDate();
      const dayOfMonth = now.getDate();

      // Demo / Preview Data mode (Priority 5) — every raw Supabase call
      // below is swapped for a filtered slice of the exact same in-memory
      // fixture (buildDemoCoreDataset), wrapped to look like a Supabase
      // response ({ data }) so every line below it — grouping, leaderboards,
      // the daily series, pace — runs completely unchanged either way.
      // Alerts/AI Insights have no fixture (nothing to fabricate an alert's
      // text from) and stay honestly empty in demo mode, same as a real org
      // with no active alerts.
      const asRes = <T,>(data: T) => Promise.resolve({ data, error: null as null });
      const demo = demoMode ? buildDemoCoreDataset() : null;

      const [curr, prev, monthPays, monthCalls, monthSetters, setterAct, alerts, insights] =
        await Promise.all([
          fetchPeriod(
            orgId!,
            range.from,
            range.to,
            { socialPlatform, acquisitionSource, webinarFilter, webinarsById },
            demoMode,
            fxFn,
          ),
          fetchPeriod(
            orgId!,
            prevFrom,
            prevTo,
            { socialPlatform, acquisitionSource, webinarFilter, webinarsById },
            demoMode,
            fxFn,
          ),
          demo
            ? asRes(
                demo.payments
                  .filter((p) => p.collected_at >= `${monthStart}T00:00:00`)
                  .map((p) => ({ amount_cents: p.amount_cents })),
              )
            : supabase
                .from("payments")
                .select("amount_cents")
                .eq("org_id", orgId!)
                // Money actually received: failed and refunded payments are not cash.
                .in("status", ["paid", "partial"])
                .gte("collected_at", `${monthStart}T00:00:00`),
          demo
            ? asRes(
                demo.calls
                  .filter((c) => c.created_at >= `${monthStart}T00:00:00`)
                  .map((c) => ({
                    cash_collected_cents: c.cash_collected_cents,
                    created_at: c.created_at,
                    original_currency: undefined as string | undefined,
                  })),
              )
            : supabase
                .from("calls")
                .select("cash_collected_cents, created_at, original_currency")
                .eq("org_id", orgId!)
                .gte("created_at", `${monthStart}T00:00:00`),
          demo
            ? asRes(
                demo.setterActivity
                  .filter((a) => a.activity_date >= monthStart)
                  .map((a) => ({
                    cash_collected_cents: a.cash_collected_cents,
                    activity_date: a.activity_date,
                    original_currency: undefined as string | undefined,
                  })),
              )
            : supabase
                .from("setter_activity")
                .select("cash_collected_cents, activity_date, original_currency")
                .eq("org_id", orgId!)
                .gte("activity_date", monthStart),
          demo
            ? asRes(
                demo.setterActivity
                  .filter((a) => a.activity_date >= range.from && a.activity_date <= range.to)
                  .map((a) => ({ ...a, original_currency: undefined as string | undefined })),
              )
            : supabase
                .from("setter_activity")
                .select(
                  "team_member_name, role, sets, closes, cash_collected_cents, total_revenue_cents, activity_date, original_currency",
                )
                .eq("org_id", orgId!)
                .gte("activity_date", range.from)
                .lte("activity_date", range.to),
          demo
            ? asRes([] as { id: string; severity: string; title: string; created_at: string }[])
            : supabase
                .from("alerts")
                .select("id, severity, title, created_at")
                .eq("org_id", orgId!)
                .eq("acknowledged", false)
                .order("created_at", { ascending: false })
                .limit(6),
          demo
            ? asRes(
                [] as {
                  id: string;
                  title: string;
                  body: string;
                  module: string;
                  created_at: string;
                }[],
              )
            : supabase
                .from("ai_insights")
                .select("id, title, body, module, created_at")
                .eq("org_id", orgId!)
                .eq("dismissed", false)
                .order("created_at", { ascending: false })
                .limit(4),
        ]);

      // Closer leaderboard from calls
      const callsForLeaders = demo
        ? await asRes(
            demo.calls
              .filter((c) => c.created_at >= fromISO && c.created_at <= toISO)
              .map((c) => ({
                closer_name: c.closer_name,
                closed: c.closed,
                cash_collected_cents: c.cash_collected_cents,
                contract_value_cents: c.contract_value_cents,
                created_at: c.created_at,
                original_currency: undefined as string | undefined,
              })),
          )
        : await supabase
            .from("calls")
            .select(
              "closer_name, closed, cash_collected_cents, contract_value_cents, created_at, original_currency",
            )
            .eq("org_id", orgId!)
            .gte("created_at", fromISO)
            .lte("created_at", toISO);
      const callList = callsForLeaders.data ?? [];
      const setterActRows = setterAct.data ?? [];
      const leaderFxRates = fxFn
        ? await fetchFxRates(
            fxFn,
            {
              rows: callList,
              getCurrency: (c: (typeof callList)[number]) => c.original_currency,
              getDate: (c: (typeof callList)[number]) => c.created_at?.slice(0, 10),
            },
            {
              rows: setterActRows,
              getCurrency: (a: (typeof setterActRows)[number]) => a.original_currency,
              getDate: (a: (typeof setterActRows)[number]) => a.activity_date,
            },
          )
        : {};
      let leaderboardFxIncomplete = false;
      const closerMap = new Map<
        string,
        { name: string; calls: number; closes: number; cash: number; revenue: number }
      >();
      for (const c of callList) {
        const name = c.closer_name ?? "Unassigned";
        const r = closerMap.get(name) ?? { name, calls: 0, closes: 0, cash: 0, revenue: 0 };
        r.calls += 1;
        if (c.closed) r.closes += 1;
        const cash = usdCentsFor(
          c.cash_collected_cents,
          c.original_currency,
          c.created_at?.slice(0, 10),
          leaderFxRates,
        );
        const revenue = usdCentsFor(
          c.contract_value_cents,
          c.original_currency,
          c.created_at?.slice(0, 10),
          leaderFxRates,
        );
        r.cash += cash.usd;
        r.revenue += revenue.usd;
        if (cash.excluded || revenue.excluded) leaderboardFxIncomplete = true;
        closerMap.set(name, r);
      }
      const closers = Array.from(closerMap.values())
        .sort((a, b) => b.cash - a.cash)
        .slice(0, 5);

      const setterMap = new Map<
        string,
        { name: string; sets: number; closes: number; cash: number; revenue: number }
      >();
      for (const a of setterActRows) {
        const r = setterMap.get(a.team_member_name) ?? {
          name: a.team_member_name,
          sets: 0,
          closes: 0,
          cash: 0,
          revenue: 0,
        };
        r.sets += a.sets ?? 0;
        r.closes += a.closes ?? 0;
        const cash = usdCentsFor(
          a.cash_collected_cents,
          a.original_currency,
          a.activity_date,
          leaderFxRates,
        );
        const revenue = usdCentsFor(
          a.total_revenue_cents,
          a.original_currency,
          a.activity_date,
          leaderFxRates,
        );
        r.cash += cash.usd;
        r.revenue += revenue.usd;
        if (cash.excluded || revenue.excluded) leaderboardFxIncomplete = true;
        setterMap.set(a.team_member_name, r);
      }
      const setters = Array.from(setterMap.values())
        .sort((a, b) => b.sets - a.sets)
        .slice(0, 5);

      // Daily series
      const seriesDays = Math.min(60, days);
      type SeriesPoint = {
        d: string;
        cash: number;
        leads: number;
        views: number;
        calls: number;
        showed: number;
        offers: number;
        closed: number;
        contractValue: number;
      };
      const series: SeriesPoint[] = [];
      const fromTime = new Date(range.from).getTime();
      for (let i = 0; i < seriesDays; i++) {
        const dt = new Date(fromTime + i * 86400e3);
        series.push({
          d: dt.toISOString().slice(5, 10),
          cash: 0,
          leads: 0,
          views: 0,
          calls: 0,
          showed: 0,
          offers: 0,
          closed: 0,
          contractValue: 0,
        });
      }
      const [seriesPays, seriesLeads, seriesCalls, seriesSetters, seriesContent] = demo
        ? await Promise.all([
            asRes(
              demo.payments
                .filter((p) => p.collected_at >= fromISO && p.collected_at <= toISO)
                .map((p) => ({ amount_cents: p.amount_cents, collected_at: p.collected_at })),
            ),
            asRes(
              demo.leads
                .filter((l) => l.created_at >= fromISO && l.created_at <= toISO)
                .map((l) => ({ created_at: l.created_at })),
            ),
            asRes(
              demo.calls
                .filter((c) => c.created_at >= fromISO && c.created_at <= toISO)
                .map((c) => ({
                  showed: c.showed,
                  closed: c.closed,
                  offer_made: c.offer_made,
                  contract_value_cents: c.contract_value_cents,
                  cash_collected_cents: c.cash_collected_cents,
                  created_at: c.created_at,
                  original_currency: undefined as string | undefined,
                })),
            ),
            asRes(
              demo.setterActivity
                .filter((a) => a.activity_date >= range.from && a.activity_date <= range.to)
                .map((a) => ({ ...a, original_currency: undefined as string | undefined })),
            ),
            asRes(
              demo.contentMetrics
                .filter((m) => m.captured_at >= fromISO && m.captured_at <= toISO)
                .map((m) => ({ views: m.views, captured_at: m.captured_at })),
            ),
          ])
        : await Promise.all([
            supabase
              .from("payments")
              .select("amount_cents, collected_at")
              .eq("org_id", orgId!)
              // Money actually received: failed and refunded payments are not cash.
              .in("status", ["paid", "partial"])
              .gte("collected_at", fromISO)
              .lte("collected_at", toISO),
            supabase
              .from("leads")
              .select("created_at")
              .eq("org_id", orgId!)
              .gte("created_at", fromISO)
              .lte("created_at", toISO),
            supabase
              .from("calls")
              .select(
                "showed, closed, offer_made, contract_value_cents, cash_collected_cents, created_at, original_currency",
              )
              .eq("org_id", orgId!)
              .gte("created_at", fromISO)
              .lte("created_at", toISO),
            supabase
              .from("setter_activity")
              .select(
                "cash_collected_cents, calls_on_calendar, sets, live_calls, closes, activity_date, original_currency",
              )
              .eq("org_id", orgId!)
              .gte("activity_date", range.from)
              .lte("activity_date", range.to),
            supabase
              .from("content_metrics")
              .select("views, captured_at")
              .eq("org_id", orgId!)
              .gte("captured_at", fromISO)
              .lte("captured_at", toISO),
          ]);
      const idx = (iso?: string | null) => {
        if (!iso) return -1;
        const k = iso.slice(5, 10);
        return series.findIndex((s) => s.d === k);
      };
      const seriesCallRows = seriesCalls.data ?? [];
      const seriesSetterRows = seriesSetters.data ?? [];
      const seriesFxRates = fxFn
        ? await fetchFxRates(
            fxFn,
            {
              rows: seriesCallRows,
              getCurrency: (c: (typeof seriesCallRows)[number]) => c.original_currency,
              getDate: (c: (typeof seriesCallRows)[number]) => c.created_at?.slice(0, 10),
            },
            {
              rows: seriesSetterRows,
              getCurrency: (a: (typeof seriesSetterRows)[number]) => a.original_currency,
              getDate: (a: (typeof seriesSetterRows)[number]) => a.activity_date,
            },
          )
        : {};
      let seriesFxIncomplete = false;
      const payByDay = new Map<number, number>();
      const reportedByDay = new Map<number, number>();
      for (const p of seriesPays.data ?? []) {
        const i = idx(p.collected_at);
        if (i >= 0) payByDay.set(i, (payByDay.get(i) ?? 0) + (p.amount_cents ?? 0));
      }
      for (const cc of seriesCallRows) {
        const i = idx(cc.created_at);
        if (i < 0) continue;
        const day = cc.created_at?.slice(0, 10);
        const cash = usdCentsFor(cc.cash_collected_cents, cc.original_currency, day, seriesFxRates);
        const contract = usdCentsFor(
          cc.contract_value_cents,
          cc.original_currency,
          day,
          seriesFxRates,
        );
        reportedByDay.set(i, (reportedByDay.get(i) ?? 0) + cash.usd);
        series[i].calls += 1;
        if (cc.showed) series[i].showed += 1;
        if (cc.offer_made || cc.closed) series[i].offers += 1;
        if (cc.closed) series[i].closed += 1;
        series[i].contractValue += contract.usd;
        if (cash.excluded || contract.excluded) seriesFxIncomplete = true;
      }
      for (const a of seriesSetterRows) {
        const i = idx(a.activity_date);
        if (i < 0) continue;
        const cash = usdCentsFor(
          a.cash_collected_cents,
          a.original_currency,
          a.activity_date,
          seriesFxRates,
        );
        reportedByDay.set(i, (reportedByDay.get(i) ?? 0) + cash.usd);
        series[i].calls = Math.max(series[i].calls, a.calls_on_calendar ?? a.sets ?? 0);
        series[i].showed = Math.max(series[i].showed, a.live_calls ?? 0);
        series[i].closed = Math.max(series[i].closed, a.closes ?? 0);
        if (cash.excluded) seriesFxIncomplete = true;
      }
      for (let i = 0; i < series.length; i++)
        series[i].cash = Math.max(payByDay.get(i) ?? 0, reportedByDay.get(i) ?? 0);
      for (const l of seriesLeads.data ?? []) {
        const i = idx(l.created_at);
        if (i >= 0) series[i].leads += 1;
      }
      for (const m of seriesContent.data ?? []) {
        const i = idx(m.captured_at);
        if (i >= 0) series[i].views += m.views ?? 0;
      }

      // Funnel with conversion percentages
      const funnel = [
        { stage: "Views", value: curr.views, conv: null as string | null },
        {
          stage: "Leads",
          value: curr.newLeads,
          conv: curr.views ? pct(curr.newLeads, curr.views) : null,
        },
        {
          stage: "Booked",
          value: curr.totalCalls,
          conv: curr.newLeads ? pct(curr.totalCalls, curr.newLeads) : null,
        },
        {
          stage: "Showed",
          value: curr.showed,
          conv: curr.totalCalls ? pct(curr.showed, curr.totalCalls) : null,
        },
        {
          stage: "Offers",
          value: curr.offers,
          conv: curr.showed ? pct(curr.offers, curr.showed) : null,
        },
        // Disqualification can happen at any point in the pipeline, not one
        // fixed linear step downstream of Offers — so unlike every other
        // stage here, it has no adjacent-stage conversion % of its own (see
        // src/lib/disqualification.ts and the funnel-diagnostic cap/leak
        // engine below, which both deliberately exclude it from the
        // sequential conversion chain while still showing it as a stage).
        {
          stage: "Disqualified",
          value: curr.disqualified,
          conv: null,
        },
        {
          stage: "Closed",
          value: curr.closed,
          conv: curr.offers ? pct(curr.closed, curr.offers) : null,
        },
      ];

      // Pace predictor
      const monthPaymentsCash = (monthPays.data ?? []).reduce(
        (s, p) => s + (p.amount_cents ?? 0),
        0,
      );
      const monthCallRows = (monthCalls.data ?? []) as Array<{
        cash_collected_cents: number | null;
        created_at: string | null;
        original_currency?: string | null;
      }>;
      const monthSetterRows = (monthSetters.data ?? []) as Array<{
        cash_collected_cents: number | null;
        activity_date: string | null;
        original_currency?: string | null;
      }>;
      const monthFxRates = fxFn
        ? await fetchFxRates(
            fxFn,
            {
              rows: monthCallRows,
              getCurrency: (c: (typeof monthCallRows)[number]) => c.original_currency,
              getDate: (c: (typeof monthCallRows)[number]) => c.created_at?.slice(0, 10),
            },
            {
              rows: monthSetterRows,
              getCurrency: (a: (typeof monthSetterRows)[number]) => a.original_currency,
              getDate: (a: (typeof monthSetterRows)[number]) => a.activity_date,
            },
          )
        : {};
      const monthCallsCashSum = sumNormalizedCents(
        monthCallRows,
        (c) => c.cash_collected_cents,
        (c) => c.original_currency,
        (c) => c.created_at?.slice(0, 10),
        monthFxRates,
      );
      const monthSetterCashSum = sumNormalizedCents(
        monthSetterRows,
        (a) => a.cash_collected_cents,
        (a) => a.original_currency,
        (a) => a.activity_date,
        monthFxRates,
      );
      const monthReportedCash = monthCallsCashSum.usdCents + monthSetterCashSum.usdCents;
      const monthCash = Math.max(monthPaymentsCash, monthReportedCash);
      const monthPaceFxIncomplete = !monthCallsCashSum.isComplete || !monthSetterCashSum.isComplete;
      const dailyPace = dayOfMonth > 0 ? monthCash / dayOfMonth : 0;
      const projection = dailyPace * daysInMonth;

      return {
        curr,
        prev,
        series,
        seriesFxIncomplete,
        closers,
        setters,
        leaderboardFxIncomplete,
        funnel,
        alerts: alerts.data ?? [],
        insights: insights.data ?? [],
        pace: {
          monthCash,
          projection,
          dayOfMonth,
          daysInMonth,
          dailyPace,
          fxIncomplete: monthPaceFxIncomplete,
        },
      };
    },
  });

  type DashboardPeriod = Awaited<ReturnType<typeof fetchPeriod>>;
  const c = stats?.curr as DashboardPeriod | undefined;
  const p = stats?.prev as DashboardPeriod | undefined;

  // Leaderboards get their own independently-overridable date range, same C3
  // pattern the rep dashboards already established — defaults to the page
  // range until explicitly overridden.
  const [closerMetric, setCloserMetric] = useState("cash");
  const [setterMetric, setSetterMetric] = useState("cash");
  const [lbOverride, setLbOverride] = useState<DateRange | null>(null);
  const lbRange = lbOverride ?? range;

  // Independent from the main dashboard query above (same C3 convention rep
  // dashboards use) so overriding the leaderboard's own date range actually
  // refetches scoped data instead of just relabeling the main-range numbers.
  const { data: lbData } = useQuery({
    queryKey: ["hub-leaderboard", orgId, lbRange.from, lbRange.to, devBypass, demoMode],
    enabled: !!orgId,
    queryFn: async (): Promise<{
      closers: HubCloserPerson[];
      setters: HubSetterPerson[];
      fxIncomplete: boolean;
    }> => {
      if (devBypass) {
        const m = mockDashboardStats(lbRange.from, lbRange.to);
        return { closers: m.closers, setters: m.setters, fxIncomplete: false };
      }
      const fromISO = `${lbRange.from}T00:00:00`;
      const toISO = `${lbRange.to}T23:59:59`;
      const demoLb = demoMode ? buildDemoCoreDataset() : null;
      const [callsRes, settersRes] = demoLb
        ? [
            {
              data: demoLb.calls
                .filter((c) => c.created_at >= fromISO && c.created_at <= toISO)
                .map((c) => ({
                  closer_name: c.closer_name,
                  closed: c.closed,
                  cash_collected_cents: c.cash_collected_cents,
                  contract_value_cents: c.contract_value_cents,
                  created_at: c.created_at,
                  original_currency: undefined as string | undefined,
                })),
            },
            {
              data: demoLb.setterActivity
                .filter((a) => a.activity_date >= lbRange.from && a.activity_date <= lbRange.to)
                .map((a) => ({ ...a, original_currency: undefined as string | undefined })),
            },
          ]
        : await Promise.all([
            supabase
              .from("calls")
              .select(
                "closer_name, closed, cash_collected_cents, contract_value_cents, created_at, original_currency",
              )
              .eq("org_id", orgId!)
              .gte("created_at", fromISO)
              .lte("created_at", toISO),
            supabase
              .from("setter_activity")
              .select(
                "team_member_name, sets, closes, cash_collected_cents, total_revenue_cents, activity_date, original_currency",
              )
              .eq("org_id", orgId!)
              .gte("activity_date", lbRange.from)
              .lte("activity_date", lbRange.to),
          ]);
      const lbCallRows = callsRes.data ?? [];
      const lbSetterRows = settersRes.data ?? [];
      const lbFxRates = await fetchFxRates(
        fxFn,
        {
          rows: lbCallRows,
          getCurrency: (c: (typeof lbCallRows)[number]) => c.original_currency,
          getDate: (c: (typeof lbCallRows)[number]) => c.created_at?.slice(0, 10),
        },
        {
          rows: lbSetterRows,
          getCurrency: (a: (typeof lbSetterRows)[number]) => a.original_currency,
          getDate: (a: (typeof lbSetterRows)[number]) => a.activity_date,
        },
      );
      let lbFxIncomplete = false;
      const closerMap = new Map<string, HubCloserPerson>();
      for (const c of lbCallRows) {
        const name = c.closer_name ?? "Unassigned";
        const r = closerMap.get(name) ?? { name, calls: 0, closes: 0, cash: 0, revenue: 0 };
        r.calls += 1;
        if (c.closed) r.closes += 1;
        const cash = usdCentsFor(
          c.cash_collected_cents,
          c.original_currency,
          c.created_at?.slice(0, 10),
          lbFxRates,
        );
        const revenue = usdCentsFor(
          c.contract_value_cents,
          c.original_currency,
          c.created_at?.slice(0, 10),
          lbFxRates,
        );
        r.cash += cash.usd;
        r.revenue += revenue.usd;
        if (cash.excluded || revenue.excluded) lbFxIncomplete = true;
        closerMap.set(name, r);
      }
      const setterMap = new Map<string, HubSetterPerson>();
      for (const a of lbSetterRows) {
        const r = setterMap.get(a.team_member_name) ?? {
          name: a.team_member_name,
          sets: 0,
          closes: 0,
          cash: 0,
          revenue: 0,
        };
        r.sets += a.sets ?? 0;
        r.closes += a.closes ?? 0;
        const cash = usdCentsFor(
          a.cash_collected_cents,
          a.original_currency,
          a.activity_date,
          lbFxRates,
        );
        const revenue = usdCentsFor(
          a.total_revenue_cents,
          a.original_currency,
          a.activity_date,
          lbFxRates,
        );
        r.cash += cash.usd;
        r.revenue += revenue.usd;
        if (cash.excluded || revenue.excluded) lbFxIncomplete = true;
        setterMap.set(a.team_member_name, r);
      }
      return {
        closers: Array.from(closerMap.values()),
        setters: Array.from(setterMap.values()),
        fxIncomplete: lbFxIncomplete,
      };
    },
  });

  const hubSeries = stats?.series ?? [];
  const hubLabels = hubSeries.map((point) => point.d);
  const reachConversionSeries = hubSeries.map((point) =>
    Number(point.views ?? 0) > 0 ? (Number(point.leads ?? 0) / Number(point.views ?? 0)) * 100 : 0,
  );
  const moneySeries: MoneyPoint[] = useMemo(
    () => (stats?.series ?? []).map((s) => ({ d: s.d, cash: s.cash, revenue: s.contractValue })),
    [stats?.series],
  );
  const cashRatePct = c?.contractValue ? (c.cash / c.contractValue) * 100 : undefined;
  const prevCashRatePct = p?.contractValue ? (p.cash / p.contractValue) * 100 : undefined;

  // Level 3 · Content attribution — reuses the same canonical multi-touch
  // engine (buildAttributionPathsForModel) the Content Command Center runs,
  // scoped to the Main Hub's own date range (same independent-query
  // convention as the leaderboards above). Never a second attribution engine
  // — just a lighter query against the shared model logic.
  const [attributionModel, setAttributionModel] = useState<AttributionModel>("first_touch");
  const { data: attribution } = useQuery({
    queryKey: ["hub-attribution", orgId, range.from, range.to, devBypass, demoMode],
    enabled: !!orgId,
    queryFn: async () => {
      if (devBypass) {
        return {
          pathsByModel: {} as Record<AttributionModel, CanonicalLifecycleAttributionPath[]>,
          contentMeta: new Map<string, { title: string; platform: string; views: number }>(),
          bookedByContent: new Map<string, number>(),
          showedByContent: new Map<string, number>(),
          closedCalls: [] as {
            id: string;
            created_at: string | null;
            contract_value_cents: number | null;
            cash_collected_cents: number | null;
            lead_id: string | null;
            source_content_id: string | null;
          }[],
        };
      }
      // Demo / Preview Data mode (Priority 5) — reuses the Attribution
      // Command Center's own hand-authored fixture (buildDemoAttributionDataset,
      // already deliberately branching/merging across content pieces) rather
      // than a second content-attribution dataset, plus this page's own
      // content view counts (buildDemoCoreDataset) for the views column.
      if (demoMode) {
        const attrDemo = buildDemoAttributionDataset();
        const coreDemo = buildDemoCoreDataset();
        const modelInput = {
          leads: attrDemo.leadRows.map((l) => ({
            id: l.id,
            created_at: l.created_at,
            source_content_id: l.source_content_id,
          })),
          calls: attrDemo.callRows
            .filter((c) => c.closed)
            .map((c) => ({
              id: c.id,
              lead_id: c.lead_id,
              created_at: c.created_at,
              closed: true,
              source_content_id: c.source_content_id,
            })),
          touches: attrDemo.touchRows,
          sampleSize: attrDemo.callRows.filter((c) => c.closed).length,
        };
        const pathsByModel = Object.fromEntries(
          ATTRIBUTION_MODELS.map((model) => [
            model,
            buildAttributionPathsForModel(model, modelInput),
          ]),
        ) as Record<AttributionModel, CanonicalLifecycleAttributionPath[]>;
        const contentMeta = new Map<string, { title: string; platform: string; views: number }>();
        for (const piece of attrDemo.contentRows) {
          const views = coreDemo.contentMetrics
            .filter((m) => m.content_id === piece.id)
            .reduce((s, m) => s + m.views, 0);
          contentMeta.set(piece.id, {
            title: piece.title,
            platform: normalizeSocialPlatform(piece.platform, piece.source_platform),
            views,
          });
        }
        const bookedByContent = new Map<string, number>();
        const showedByContent = new Map<string, number>();
        for (const call of attrDemo.callRows) {
          if (!call.source_content_id) continue;
          bookedByContent.set(
            call.source_content_id,
            (bookedByContent.get(call.source_content_id) ?? 0) + 1,
          );
          if (call.showed) {
            showedByContent.set(
              call.source_content_id,
              (showedByContent.get(call.source_content_id) ?? 0) + 1,
            );
          }
        }
        return {
          pathsByModel,
          contentMeta,
          bookedByContent,
          showedByContent,
          closedCalls: attrDemo.callRows.filter((c) => c.closed),
        };
      }
      const fromISO = `${range.from}T00:00:00`;
      const toISO = `${range.to}T23:59:59`;
      const [leadsRes, callsRes, touchesRes, closedRes, metricsRes] = await Promise.all([
        supabase
          .from("leads")
          .select("id, created_at, source_content_id")
          .eq("org_id", orgId!)
          .gte("created_at", fromISO)
          .lte("created_at", toISO),
        // ALL calls (not just closed) — needed for real Booked/Showed counts
        // per content via the call's own direct source_content_id field.
        // This is a call-level fact independent of which touch-attribution
        // model is selected above, so it's computed once, not per model.
        supabase
          .from("calls")
          .select(
            "id, lead_id, created_at, closed, showed, source_content_id, cash_collected_cents",
          )
          .eq("org_id", orgId!)
          .gte("created_at", fromISO)
          .lte("created_at", toISO),
        supabase
          .from("lead_content_touches")
          .select("id, lead_id, content_id, touched_at")
          .eq("org_id", orgId!)
          .gte("touched_at", fromISO)
          .lte("touched_at", toISO),
        supabase
          .from("calls")
          .select(
            "id, created_at, contract_value_cents, cash_collected_cents, lead_id, source_content_id",
          )
          .eq("org_id", orgId!)
          .eq("closed", true)
          .gte("created_at", fromISO)
          .lte("created_at", toISO),
        supabase
          .from("content_metrics")
          .select("content_id, views, content_pieces!inner(title, platform, source_platform)")
          .eq("org_id", orgId!)
          .gte("captured_at", fromISO)
          .lte("captured_at", toISO),
      ]);
      const modelInput = {
        leads: (leadsRes.data ?? []).map((l) => ({
          id: l.id,
          created_at: l.created_at,
          source_content_id: l.source_content_id,
        })),
        calls: (closedRes.data ?? []).map((c2) => ({
          id: c2.id,
          lead_id: c2.lead_id,
          created_at: c2.created_at,
          closed: true,
          source_content_id: c2.source_content_id,
        })),
        touches: touchesRes.data ?? [],
        sampleSize: closedRes.data?.length ?? 0,
      };
      const pathsByModel = Object.fromEntries(
        ATTRIBUTION_MODELS.map((model) => [
          model,
          buildAttributionPathsForModel(model, modelInput),
        ]),
      ) as Record<AttributionModel, CanonicalLifecycleAttributionPath[]>;
      const contentMeta = new Map<string, { title: string; platform: string; views: number }>();
      for (const m of metricsRes.data ?? []) {
        const cp = Array.isArray(m.content_pieces) ? m.content_pieces[0] : m.content_pieces;
        if (!m.content_id) continue;
        const existing = contentMeta.get(m.content_id);
        contentMeta.set(m.content_id, {
          title: cp?.title ?? "(untitled)",
          // `content_pieces.platform` is a content-FORMAT enum
          // (reel/tiktok/youtube/carousel/...), not a platform name —
          // resolved through the same normalizeSocialPlatform(platform,
          // source_platform) call used everywhere else this app derives a
          // real channel name from a content piece.
          platform: normalizeSocialPlatform(cp?.platform, cp?.source_platform),
          views: (existing?.views ?? 0) + (m.views ?? 0),
        });
      }
      const bookedByContent = new Map<string, number>();
      const showedByContent = new Map<string, number>();
      for (const call of callsRes.data ?? []) {
        if (!call.source_content_id) continue;
        bookedByContent.set(
          call.source_content_id,
          (bookedByContent.get(call.source_content_id) ?? 0) + 1,
        );
        if (call.showed) {
          showedByContent.set(
            call.source_content_id,
            (showedByContent.get(call.source_content_id) ?? 0) + 1,
          );
        }
      }
      return {
        pathsByModel,
        contentMeta,
        bookedByContent,
        showedByContent,
        closedCalls: closedRes.data ?? [],
      };
    },
  });

  // Level 1 pacing target — rolls up the real, individually-configured closer
  // "Cash Collected" monthly targets from the Rep KPI Target Engine (never an
  // invented company-wide number). Anchored to the calendar month containing
  // today, matching periodWindow's own calendar-month semantics — deliberately
  // independent of the page's own (possibly partial/custom) date range.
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

  const todayISO = new Date().toISOString().slice(0, 10);
  const { data: closerCashTargetCents } = useQuery({
    queryKey: ["hub-cash-target", orgId, devBypass],
    enabled: !!orgId && !devBypass,
    queryFn: async () => {
      const records = await fetchRepKpiTargets(orgId!, "closer");
      const active = currentTargetsAsOf(records, todayISO).filter(
        (r) => r.metricKey === "cash_collected_cents" && r.period === "monthly",
      );
      return active.reduce((sum, r) => sum + r.targetValue, 0);
    },
  });
  const targetProgress = stats?.pace
    ? computeTargetProgress({
        format: "money_cents",
        period: "monthly",
        anchorISODate: todayISO,
        targetValue:
          closerCashTargetCents && closerCashTargetCents > 0 ? closerCashTargetCents : null,
        actualValue: stats.pace.monthCash,
      })
    : null;

  // Level 3/4 detail-panel state — same click-any-metric pattern the rep
  // dashboards use (MetricDetailPanel + Derivation), scoped to whichever
  // funnel stage or attribution content row was clicked.
  type HubDetailSelection =
    | { kind: "funnel"; index: number }
    | { kind: "attribution"; contentId: string; label: string }
    | { kind: "disqualified" };
  const [hubSelected, setHubSelected] = useState<HubDetailSelection | null>(null);

  // Level 4 · Funnel diagnostic — reshapes the already-computed funnel counts
  // (both periods) into FunnelStage[] for FunnelInstrument + the shared
  // deriveCap/deriveWorking engine. No new numbers, just the existing
  // curr/prev totals in the shape that engine expects.
  const funnelStages: DerivedFunnelStage[] = useMemo(
    () =>
      (stats?.funnel ?? []).map((f, i) => ({
        key: FUNNEL_LABELS[i]?.toLowerCase() ?? f.stage.toLowerCase(),
        label: f.stage,
        value: f.value,
        spectrum: FUNNEL_SPECTRUM[i] ?? "mid",
      })),
    [stats?.funnel],
  );
  const prevFunnelStages: DerivedFunnelStage[] = useMemo(
    () =>
      p
        ? [
            { key: "views", label: "Views", value: p.views, spectrum: "cold" as SpectrumPosition },
            {
              key: "leads",
              label: "Leads",
              value: p.newLeads,
              spectrum: "cold" as SpectrumPosition,
            },
            {
              key: "booked",
              // Calls scheduled in the range, not bookings made in it — the
              // funnel's show rate is measured against these.
              label: "On Calendar",
              value: p.totalCalls,
              spectrum: "mid" as SpectrumPosition,
            },
            {
              key: "showed",
              label: "Showed",
              value: p.showed,
              spectrum: "mid" as SpectrumPosition,
            },
            {
              key: "offers",
              label: "Offers",
              value: p.offers,
              spectrum: "mid" as SpectrumPosition,
            },
            {
              key: "disqualified",
              label: "Disqualified",
              value: p.disqualified,
              spectrum: "mid" as SpectrumPosition,
            },
            {
              key: "closed",
              label: "Closed",
              value: p.closed,
              spectrum: "hot" as SpectrumPosition,
            },
          ]
        : [],
    [p],
  );
  // deriveCap/deriveWorking always exclude Views: it's impressions, a
  // different unit/scale than every downstream stage's head-count, so any
  // rate comparison that included it (leak-finding, "what's working",
  // capped-upside math) would either spuriously win/lose or produce a wildly
  // inflated estimate purely from the unit mismatch, not real funnel health.
  // capStages therefore starts at Leads — deriveCap's own "needs 2 upstream
  // stages" rule then correctly leaves Booked (only Leads behind it) as
  // insufficient too, same as it already does for Leads itself.
  //
  // Disqualified is also excluded here (same reasoning as Views, different
  // cause): it isn't a sequential conversion step — a lead can be
  // disqualified at any point in the pipeline — so it has no real
  // "adjacent-stage" conversion rate, and including it would corrupt
  // Closed's own cap/leak derivation (which must still be measured against
  // Offers, not against the leak-count sitting visually between them).
  const capStages = useMemo(
    () => funnelStages.filter((s) => s.key !== "disqualified").slice(1),
    [funnelStages],
  );
  const prevCapStages = useMemo(
    () => prevFunnelStages.filter((s) => s.key !== "disqualified").slice(1),
    [prevFunnelStages],
  );
  // capStages (5 stages: Leads/Booked/Showed/Offers/Closed) and the full
  // funnelStages (7, Disqualified inserted at index 5) are no longer a flat
  // +1 offset of each other — capToFunnelIndex/funnelToCapIndex translate
  // between the two index spaces at the one seam (Closed) where they diverge.
  const capToFunnelIndex = (i: number) => (i <= 3 ? i + 1 : i + 2);
  const funnelToCapIndex = (i: number) => (i <= 4 ? i - 1 : i - 2);
  const funnelWorking = useMemo(
    () => deriveWorking(capStages, prevCapStages, minCapSample),
    [capStages, prevCapStages, minCapSample],
  );
  // Largest leak = the adjacent stage pair (within capStages) with the
  // lowest conversion rate, gated by the same sample-size floor deriveCap
  // itself requires — picking "worst rate" rather than "biggest raw drop"
  // surfaces a real bottleneck instead of just whichever stage has the most
  // volume. leakCapIndex stays in capStages' own index space; leakIndex is
  // its translation into the FULL funnelStages index space (via
  // capToFunnelIndex, not a flat +1 now that Disqualified sits in between)
  // so callers can look up labels directly.
  const leakCapIndex = useMemo(() => {
    let worst: { index: number; rate: number } | null = null;
    for (let i = 2; i < capStages.length; i++) {
      const prevStage = capStages[i - 1];
      if (prevStage.value < minCapSample) continue;
      const rate = prevStage.value > 0 ? capStages[i].value / prevStage.value : 0;
      if (!worst || rate < worst.rate) worst = { index: i, rate };
    }
    return worst ? worst.index : null;
  }, [capStages, minCapSample]);
  const leakIndex = leakCapIndex != null ? capToFunnelIndex(leakCapIndex) : null;
  const leakCap = useMemo(
    () => (leakCapIndex != null ? deriveCap(capStages, leakCapIndex, minCapSample) : null),
    [capStages, leakCapIndex, minCapSample],
  );
  // Only Showed/Offers/Closed are ever selected as leakIndex (see above), so
  // only those three need an action.
  const LEAK_ACTIONS: Record<string, string> = {
    showed: "Prioritize a confirmation/reminder sequence for booked calls.",
    offers: "Review call-to-offer script consistency — offers aren't reaching enough shows.",
    closed: "Audit objection handling and post-call follow-up cadence on unclosed offers.",
  };
  const leakAction = leakIndex != null ? LEAK_ACTIONS[funnelStages[leakIndex]?.key] : undefined;

  // Level 3 · Content attribution — per-content rows for the selected model.
  // Leads/Closes/Cash/Revenue come from the canonical paths (buildAttributionPathsForModel,
  // the same engine Content Command Center uses); Booked/Showed come from the
  // direct call-level source_content_id field, which is model-independent.
  const attributionRows = useMemo(() => {
    const paths = attribution?.pathsByModel?.[attributionModel] ?? [];
    const cashById: Record<string, number | null | undefined> = {};
    const revenueById: Record<string, number | null | undefined> = {};
    for (const c2 of attribution?.closedCalls ?? []) {
      if (c2.id) {
        cashById[c2.id] = c2.cash_collected_cents;
        revenueById[c2.id] = c2.contract_value_cents;
      }
    }
    const cashAgg = aggregateCashByContent(paths, cashById);
    const revenueAgg = aggregateCashByContent(paths, revenueById);
    const cashByContent = new Map(cashAgg.map((a) => [a.contentId, a.cashCents]));
    const revenueByContent = new Map(revenueAgg.map((a) => [a.contentId, a.cashCents]));
    const leadsByContent = new Map<string, Set<string>>();
    const closesByContent = new Map<string, Set<string>>();
    for (const path of paths) {
      if (!path.contentId) continue;
      if (!leadsByContent.has(path.contentId)) leadsByContent.set(path.contentId, new Set());
      leadsByContent.get(path.contentId)!.add(path.personKey);
      if (path.callId) {
        if (!closesByContent.has(path.contentId)) closesByContent.set(path.contentId, new Set());
        closesByContent.get(path.contentId)!.add(path.callId);
      }
    }
    const contentIds = new Set<string>([
      ...leadsByContent.keys(),
      ...(attribution?.bookedByContent.keys() ?? []),
    ]);
    return Array.from(contentIds)
      .map((contentId) => {
        const meta = attribution?.contentMeta.get(contentId);
        return {
          contentId,
          title: meta?.title ?? "(untitled)",
          platform: meta?.platform ?? "Unknown",
          views: meta?.views ?? 0,
          leads: leadsByContent.get(contentId)?.size ?? 0,
          booked: attribution?.bookedByContent.get(contentId) ?? 0,
          showed: attribution?.showedByContent.get(contentId) ?? 0,
          closes: closesByContent.get(contentId)?.size ?? 0,
          cashCents: cashByContent.get(contentId) ?? 0,
          revenueCents: revenueByContent.get(contentId) ?? 0,
        };
      })
      .filter((r) => r.leads > 0 || r.booked > 0 || r.cashCents > 0)
      .sort((a, b) => b.cashCents - a.cashCents)
      .slice(0, 8);
  }, [attribution, attributionModel]);

  // Revenue by Source — top channels (grouped by platform) for the selected
  // attribution model, replacing the old "Money-origin flow" path panel with
  // a compact executive summary. Uses the same canonical paths + cash/revenue
  // maps as attributionRows above (never a second attribution engine) via the
  // shared aggregateCashByPlatform helper. Platform is resolved off the same
  // contentMeta lookup the per-content table already builds (content_pieces
  // join via content_metrics) — no new query. Attribution strength per
  // channel is the modal (most common) evidence.strength across that
  // channel's own paths — read off each path, never recomputed.
  type SourceStrength = "high" | "medium" | "low" | "unknown";
  const revenueBySourceRows = useMemo(() => {
    const paths = attribution?.pathsByModel?.[attributionModel] ?? [];
    const cashById: Record<string, number | null | undefined> = {};
    const revenueById: Record<string, number | null | undefined> = {};
    for (const c2 of attribution?.closedCalls ?? []) {
      if (c2.id) {
        cashById[c2.id] = c2.cash_collected_cents;
        revenueById[c2.id] = c2.contract_value_cents;
      }
    }
    const platformByContentId: Record<string, string | null | undefined> = {};
    attribution?.contentMeta.forEach((meta, contentId) => {
      platformByContentId[contentId] = meta.platform;
    });
    const cashByPlatform = aggregateCashByPlatform(paths, cashById, platformByContentId);
    const revenueByPlatform = aggregateCashByPlatform(paths, revenueById, platformByContentId);
    const revenueByPlatformMap = new Map(revenueByPlatform.map((r) => [r.platform, r.cashCents]));
    const strengthCountsByPlatform = new Map<string, Record<SourceStrength, number>>();
    for (const path of paths) {
      const platform =
        path.platform ?? (path.contentId ? platformByContentId[path.contentId] : null);
      if (!platform) continue;
      const bucket =
        strengthCountsByPlatform.get(platform) ??
        ({ high: 0, medium: 0, low: 0, unknown: 0 } as Record<SourceStrength, number>);
      bucket[path.evidence.strength] += 1;
      strengthCountsByPlatform.set(platform, bucket);
    }
    const modalStrength = (platform: string): SourceStrength => {
      const bucket = strengthCountsByPlatform.get(platform);
      if (!bucket) return "unknown";
      return (Object.entries(bucket) as [SourceStrength, number][]).sort(
        (a, b) => b[1] - a[1],
      )[0][0];
    };
    return cashByPlatform
      .map((row) => ({
        platform: row.platform,
        cashCents: row.cashCents,
        revenueCents: revenueByPlatformMap.get(row.platform) ?? 0,
        closes: row.callCount,
        strength: modalStrength(row.platform),
      }))
      .sort((a, b) => b.cashCents - a.cashCents)
      .slice(0, 5);
  }, [attribution, attributionModel]);

  // Two independently-typed panels (rather than one union-typed panel) so
  // each MetricDetailPanel<T> instantiation below infers its own concrete T
  // instead of TypeScript trying to unify a funnel-row shape with a
  // closed-call shape across one shared generic.
  const funnelSelectedIndex = hubSelected?.kind === "funnel" ? hubSelected.index : null;
  const funnelPanel = useMemo(() => {
    if (funnelSelectedIndex == null) return null;
    const stage = funnelStages[funnelSelectedIndex];
    if (!stage) return null;
    const leadRows = c?.leadRows ?? [];
    const callRows = c?.callRows ?? [];
    let rows: FunnelRecord[] = [];
    let emptyRowsLabel = "No records in range.";
    if (funnelSelectedIndex === 1) {
      rows = leadRows.map((r) => ({
        id: r.id,
        primary: r.full_name || r.email || "—",
        detail: r.source_platform ?? r.source_campaign ?? "—",
        date: r.created_at,
        cashCents: null,
      }));
    } else if (funnelSelectedIndex >= 2 && funnelSelectedIndex !== 5) {
      // index 5 (Disqualified) never reaches here — its stage click routes
      // straight to the canonical disqualifiedPanel below instead.
      const filterFn =
        funnelSelectedIndex === 3
          ? (r: (typeof callRows)[number]) => !!r.showed
          : funnelSelectedIndex === 4
            ? (r: (typeof callRows)[number]) => !!r.offer_made || !!r.closed
            : funnelSelectedIndex === 6
              ? (r: (typeof callRows)[number]) => !!r.closed
              : () => true;
      rows = callRows.filter(filterFn).map((r, i) => ({
        id: `${r.created_at}-${r.lead_email ?? i}`,
        primary: r.lead_email ?? "—",
        detail: r.closer_name ?? "—",
        date: r.scheduled_for ?? r.created_at,
        cashCents: r.cash_collected_cents ?? 0,
      }));
    } else {
      // Views (index 0): aggregates from content performance, not individual
      // leads — no row-level records or upstream constraint to derive.
      emptyRowsLabel = "Views aggregate from content performance — no individual records here.";
    }
    return {
      title: stage.label,
      subtitle: formatRangeLabel(range),
      columns: FUNNEL_RECORD_COLUMNS,
      rows,
      rowKey: (r: FunnelRecord) => r.id,
      // capStages excludes Views (and Disqualified — see capStages'
      // definition above), so a full-array index maps through
      // funnelToCapIndex, not a flat -1. Views itself (index 0) has no
      // representation in capStages at all — deriveCap already correctly
      // rejects Leads/Booked (capIndex 0/1, below its own "needs 2 upstream
      // stages" floor) with a specific message, rather than (for Booked)
      // wrongly using Views as its "lost population" and producing a
      // nonsensically inflated estimate.
      cap:
        funnelSelectedIndex === 0
          ? NO_UPSTREAM
          : deriveCap(capStages, funnelToCapIndex(funnelSelectedIndex), minCapSample),
      working: funnelSelectedIndex === 0 ? NO_UPSTREAM : funnelWorking,
      emptyRowsLabel,
    };
  }, [
    funnelSelectedIndex,
    funnelStages,
    capStages,
    funnelWorking,
    minCapSample,
    c,
    range,
    FUNNEL_RECORD_COLUMNS,
  ]);

  // Priority 2/3 — same canonical leads.status/calls.status === "disqualified"
  // check as every other dashboard (src/lib/disqualification.ts), not a new
  // funnel stage (disqualification can happen at any point, not just one
  // linear step — see FunnelInstrument above, which stays untouched).
  const disqualifiedPanel = useMemo(() => {
    if (hubSelected?.kind !== "disqualified") return null;
    const leadRows = c?.leadRows ?? [];
    const callRows = c?.callRows ?? [];
    const { leadIds } = computeDisqualified(leadRows, callRows);
    const callByLeadId = new Map<string, (typeof callRows)[number]>();
    for (const call of callRows) {
      if (call.status === "disqualified" && call.lead_id) callByLeadId.set(call.lead_id, call);
    }
    const rows: FunnelRecord[] = [];
    for (const lead of leadRows) {
      if (!leadIds.has(lead.id)) continue;
      const call = callByLeadId.get(lead.id);
      rows.push({
        id: lead.id,
        primary: lead.full_name || lead.email || "—",
        detail: call ? `Disqualified — logged by ${call.closer_name ?? "closer"}` : "Disqualified",
        date: call?.scheduled_for ?? call?.created_at ?? lead.created_at ?? null,
        cashCents: null,
      });
    }
    // Real disqualification events with no linked lead record (only the
    // free-text EOD Reports flow produces these) — shown, not hidden, but
    // never counted as a "lead" they can't actually be tied to.
    for (const call of callRows) {
      if (call.status !== "disqualified" || call.lead_id) continue;
      rows.push({
        id: `unattributed-${call.created_at}-${call.lead_email ?? call.closer_name ?? rows.length}`,
        primary: call.lead_email ?? "No linked lead record",
        detail: `Disqualified — logged by ${call.closer_name ?? "closer"} (no lead link)`,
        date: call.scheduled_for ?? call.created_at ?? null,
        cashCents: null,
      });
    }
    return {
      title: "Disqualified Leads",
      subtitle: formatRangeLabel(range),
      columns: FUNNEL_RECORD_COLUMNS,
      rows,
      rowKey: (r: FunnelRecord) => r.id,
      cap: {
        status: "insufficient_data" as const,
        sentence:
          "Disqualification can happen at any stage — no single upstream count to derive a loss estimate from.",
      },
      working: {
        status: "insufficient_data" as const,
        sentence: "A diagnostic count, not a funnel stage — no prior-stage comparison to derive.",
      },
      emptyRowsLabel: "No disqualified leads in this date range.",
    };
  }, [hubSelected, c, range, FUNNEL_RECORD_COLUMNS]);

  const attribSelected = hubSelected?.kind === "attribution" ? hubSelected : null;
  const attributionPanel = useMemo(() => {
    if (!attribSelected) return null;
    const paths = attribution?.pathsByModel?.[attributionModel] ?? [];
    const callIds = new Set(
      paths.filter((p2) => p2.contentId === attribSelected.contentId).map((p2) => p2.callId),
    );
    const rows = (attribution?.closedCalls ?? []).filter((c2) => c2.id && callIds.has(c2.id));
    type ClosedCall = (typeof rows)[number];
    const columns: DetailColumn<ClosedCall>[] = [
      {
        key: "date",
        label: "Closed",
        render: (r) => (r.created_at ? new Date(r.created_at).toLocaleDateString() : "—"),
      },
      {
        key: "cash",
        label: "Cash",
        align: "right",
        render: (r) => money(r.cash_collected_cents ?? 0),
      },
      {
        key: "revenue",
        label: "Revenue",
        align: "right",
        render: (r) => money(r.contract_value_cents ?? 0),
      },
    ];
    return {
      title: attribSelected.label,
      subtitle: `${ATTRIBUTION_MODEL_LABELS[attributionModel]} attribution · ${formatRangeLabel(range)}`,
      columns,
      rows,
      rowKey: (r: ClosedCall) => r.id ?? "",
      cap: NOT_A_FUNNEL_STAGE_CAP,
      working: NOT_A_FUNNEL_STAGE_WORKING,
      emptyRowsLabel: "No closed calls resolved to this content for this model.",
    };
  }, [attribSelected, attribution, attributionModel, range, money]);

  return {
    timezone,
    periodGrain,
    setPeriodGrain,
    periodMetric,
    setPeriodMetric,
    periodBoard,
    periodBoardError,
    org,
    orgId,
    contentViews,
    devBypass,
    demoMode,
    range,
    navigate,
    money,
    fxFn,
    socialPlatform,
    setSocialPlatform,
    acquisitionSource,
    setAcquisitionSource,
    webinarFilter,
    setWebinarFilter,
    paidWebinars,
    organicWebinars,
    unclassifiedWebinars,
    webinarsById,
    HUB_CLOSER_METRICS,
    HUB_SETTER_METRICS,
    FUNNEL_RECORD_COLUMNS,
    activeTierCounts,
    adSpend,
    adAttributed,
    stats,
    isLoading,
    isError,
    error,
    refetch,
    c,
    p,
    closerMetric,
    setCloserMetric,
    setterMetric,
    setSetterMetric,
    lbOverride,
    setLbOverride,
    lbRange,
    lbData,
    hubSeries,
    hubLabels,
    reachConversionSeries,
    moneySeries,
    cashRatePct,
    prevCashRatePct,
    attributionModel,
    setAttributionModel,
    attribution,
    settingsFn,
    workspaceSettings,
    minCapSample,
    todayISO,
    closerCashTargetCents,
    targetProgress,
    hubSelected,
    setHubSelected,
    funnelStages,
    prevFunnelStages,
    capStages,
    prevCapStages,
    capToFunnelIndex,
    funnelToCapIndex,
    funnelWorking,
    leakCapIndex,
    leakIndex,
    leakCap,
    LEAK_ACTIONS,
    leakAction,
    attributionRows,
    revenueBySourceRows,
    funnelSelectedIndex,
    funnelPanel,
    disqualifiedPanel,
    attribSelected,
    attributionPanel,
  };
}

export type DashboardState = ReturnType<typeof useDashboard>;
