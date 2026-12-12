import { createFileRoute } from "@tanstack/react-router";
import { TopBar } from "@/components/app-sidebar";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { BentoGrid, BentoCell } from "@/components/bento-grid";
import { KpiBand } from "@/components/kpi-band";
import { KpiCard } from "@/components/kpi-card";
import { HubOperatingMetrics } from "@/components/hub-operating-metrics";
import { RepLeaderboard } from "@/components/rep-leaderboard";
import { PeriodLeaderboard } from "@/components/dashboard/period-leaderboard";
import { MetricDetailPanel } from "@/components/metric-detail-panel";
import { FunnelInstrument } from "@/components/funnel-instrument";
import { ATTRIBUTION_MODEL_LABELS, ATTRIBUTION_MODELS } from "@/lib/content-attribution";
import type { AttributionModel } from "@/lib/acquisition";
import { pctDelta, formatRangeLabel } from "@/lib/trend";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fmt } from "@/components/dashboard/dashboard-shared";
import { CashHero } from "@/components/dashboard/cash-hero";
import { PaceTallCard } from "@/components/dashboard/pace-tall-card";
import { ExecutiveInsights } from "@/components/dashboard/executive-insights";
import { useDashboard } from "@/components/dashboard/use-dashboard";
import { DashboardFilters } from "@/components/dashboard/dashboard-filters";
import { PaidAdPerformance } from "@/components/dashboard/paid-ad-performance";
import { RevenueBySource } from "@/components/dashboard/revenue-by-source";
import { ContentRevenueTable } from "@/components/dashboard/content-revenue-table";

export const Route = createFileRoute("/_authenticated/dashboard")({ component: Dashboard });

function Dashboard() {
  const dash = useDashboard();
  const {
    range,
    navigate,
    money,
    HUB_CLOSER_METRICS,
    HUB_SETTER_METRICS,
    activeTierCounts,
    stats,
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
    moneySeries,
    prevCashRatePct,
    attributionModel,
    setAttributionModel,
    targetProgress,
    hubSelected,
    setHubSelected,
    funnelStages,
    capStages,
    leakCapIndex,
    leakIndex,
    leakCap,
    leakAction,
    funnelPanel,
    disqualifiedPanel,
    attributionPanel,
  } = dash;
  // Total Views from the connected social channels (Content Command Center),
  // when Windsor.ai is connected and at least one channel reported.
  const liveViews =
    dash.contentViews?.connected && dash.contentViews.counted.length > 0 ? dash.contentViews : null;
  const liveViewsByDay = new Map((liveViews?.daily ?? []).map((d) => [d.date.slice(5), d.views]));

  return (
    <>
      <TopBar
        title="Executive Command Center"
        subtitle="Real-time KPIs across content, attribution, and sales"
        showDateRange
      />
      <div className="space-y-6 p-4 md:p-6">
        <DashboardFilters dash={dash} />
        {isError && (
          <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 animate-in fade-in-0 slide-in-from-top-1 duration-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-destructive">
                Couldn't load dashboard data
              </div>
              <div className="text-xs text-muted-foreground truncate">
                {error instanceof Error ? error.message : "Unknown error"}
              </div>
            </div>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => refetch()}>
              Retry
            </Button>
          </div>
        )}

        {/* Cash Collected mega-hero (Phase 4) — the page's one hero moment (B1): mega
            number + count-up, daily-cash area chart as an ambient background, delta vs
            prior period, and month-end pace folded in. Replaces the standalone PaceCard
            (relocated here, not removed — same monthCash/projection/dailyPace/progress
            values, now paired with the number they're pacing against). Promoted to the
            very top of the page — the first content block after the filter bar — so the
            two numbers that matter most (cash collected vs. revenue, and where the month
            is pacing to land) are the first thing anyone sees. */}
        {/* cols=3: hero (col-span-2) + tall (col-span-1) sum to exactly 3 —
            the default cols=4 left the 4th column empty at wide viewports,
            a real regression this project's own bento-gap assertion should
            have caught (see Playwright verification below). */}
        {/* Gated behind !!stats, not !isLoading — confirmed real bug otherwise on
            two levels. (1) CashHero mounted unconditionally, so on every load/
            date-range change it first mounted with curr=undefined, and useCountUp's
            "skip animation on first mount" logic locked onto that placeholder 0 as
            its baseline, then visibly animated up over 700ms while WeeklyDigest
            (which waits for curr to be defined before rendering at all) snapped
            straight to the already-resolved value — same number, two different-
            looking states on screen at once purely from render timing, not a data
            divergence. (2) Gating on `!isLoading` alone doesn't close this: this
            query is `enabled: !!orgId`, and orgId itself comes from an async
            useCurrentOrg() query — react-query's `isLoading` is `isPending &&
            isFetching`, which is *false* while a disabled query is waiting on its
            `enabled` condition (not yet fetching), even though `stats` is still
            undefined. `!!stats` is the actual "do we have real data" check. */}
        {!!stats && (
          <>
            <BentoGrid rowHeight="11.75rem" cols={3}>
              <BentoCell span="hero">
                <CashHero
                  curr={c?.cash}
                  prev={p?.cash}
                  revenue={c?.contractValue}
                  series={moneySeries}
                  pace={stats?.pace}
                  prevCashRatePct={prevCashRatePct}
                />
              </BentoCell>
              <BentoCell span="tall">
                <PaceTallCard pace={stats?.pace} targetProgress={targetProgress} />
              </BentoCell>
            </BentoGrid>
          </>
        )}

        {/* Executive portfolio row — the rest of the money + portfolio state,
            right under the cash hero above. Cash Collected/Total Revenue
            aren't repeated as plain KpiCards here (the hero above already
            owns that number) — this row now covers what the hero doesn't:
            portfolio tier counts. (Low-ticket MRR was removed in the 2026-12
            card audit: nothing links a client to a recurring plan.) Ad Cash Collected/Ad Total Revenue/
            Ad Spend/ROAS moved into their own "Paid Ad Performance" section
            further down the page — a distinct, narrower figure from the cash/
            revenue above, kept out of the top row so it doesn't compete with
            the page's real headline numbers. */}
        {!!stats && (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {/* These two plot the same per-day `stats.series` the cash hero
                above already charts — the daily numbers were always there,
                the tiles just never asked for them and so rendered the
                "no daily series" state against a real series. */}
            <KpiCard
              label="Total Cash Collected"
              value={money(c?.cash ?? 0)}
              spectrum="hot"
              spark={stats.series.map((point) => point.cash)}
              sparkLabels={stats.series.map((point) => point.d)}
              supporting={formatRangeLabel(range) + (c?.fxIncomplete ? " · FX incomplete" : "")}
            />
            <KpiCard
              label="Total Revenue Generated"
              value={money(c?.contractValue ?? 0)}
              spectrum="hot"
              spark={stats.series.map((point) => point.contractValue)}
              sparkLabels={stats.series.map((point) => point.d)}
              supporting={formatRangeLabel(range) + (c?.fxIncomplete ? " · FX incomplete" : "")}
            />
            <KpiCard
              label="Low Ticket Active"
              value={fmt(activeTierCounts?.low ?? 0)}
              supporting={
                activeTierCounts ? `of ${fmt(activeTierCounts.total)} active clients` : undefined
              }
              spectrum="cold"
              onClick={() => navigate({ to: "/payments" } as never)}
            />
            <KpiCard
              label="High Ticket Active"
              value={fmt(activeTierCounts?.high ?? 0)}
              supporting={
                activeTierCounts ? `of ${fmt(activeTierCounts.total)} active clients` : undefined
              }
              spectrum="mid"
              onClick={() => navigate({ to: "/payments" } as never)}
            />
          </div>
        )}

        {/* Company KPIs stay focused on executive-level measures. Detailed
            funnel stages remain in Level 3 and are not duplicated here.
            Revenue Generated (formerly labeled "Contract Value / Cash" here)
            moved to the top executive KPI row below — one home, not two. */}
        {!!stats && (
          <KpiBand
            title="Company KPIs"
            items={[
              {
                key: "newLeads",
                label: "New Leads",
                value: fmt(c?.newLeads ?? 0),
                spectrum: "cold",
                emphasis: "subtle",
                spark: stats.series.map((point) => point.leads),
                sparkLabels: stats.series.map((point) => point.d),
                sparkVariant: "bar",
                deltaPct: pctDelta(c?.newLeads ?? 0, p?.newLeads ?? 0),
                priorValue: fmt(p?.newLeads ?? 0),
                empty: !c?.newLeads,
                emptyHint: "No new leads logged in this range.",
              },
              liveViews
                ? {
                    key: "totalViews",
                    label: "Total Views",
                    value: fmt(liveViews.current ?? 0),
                    spectrum: "cold",
                    spark: stats.series.map((point) => liveViewsByDay.get(point.d) ?? 0),
                    sparkLabels: stats.series.map((point) => point.d),
                    deltaPct: liveViews.hasPrevious
                      ? pctDelta(liveViews.current ?? 0, liveViews.previous ?? 0)
                      : undefined,
                    priorValue: liveViews.hasPrevious ? fmt(liveViews.previous ?? 0) : undefined,
                    empty: !liveViews.current,
                    emptyHint: "No organic views reported for this range yet.",
                  }
                : {
                    key: "totalViews",
                    label: "Total Views",
                    value: fmt(c?.views ?? 0),
                    spectrum: "cold",
                    spark: stats.series.map((point) => point.views),
                    sparkLabels: stats.series.map((point) => point.d),
                    deltaPct: pctDelta(c?.views ?? 0, p?.views ?? 0),
                    priorValue: fmt(p?.views ?? 0),
                    empty: !c?.views,
                    emptyHint: "Log content metrics to see views here.",
                  },
            ]}
          />
        )}

        {/* Paid Ad Performance — Ad Cash Collected/Ad Total Revenue are a
            DIFFERENT, narrower figure than Total Cash Collected/Total Revenue
            Generated above — only the portion of cash/revenue from closed
            calls whose lead is attributed to a paid channel (real
            leads.traffic_source_id → traffic_sources.category join), never
            the same number relabeled. Ad Spend/ROAS read the same real
            acquisition_spend table Webinar Analytics uses, just org-wide
            instead of per-webinar — honestly "Not tracked" (not a fake
            number) wherever no spend/attribution data exists yet. Kept in
            its own section, below the headline cash numbers, so it never
            competes with them for top-of-page attention. */}
        <PaidAdPerformance dash={dash} />

        <div className="mt-8 mb-4 flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
          Level 2 · Operating performance
        </div>
        {/* Operating metrics — VSL/Applications/Rep-efficiency/Client-momentum
            data that used to live in the flat `HubMetrics` bands before Part 6
            deleted that module without folding any of it back in (confirmed
            real data loss, not a UI opinion). Restored via the same composed
            KpiBand/RateSmallMultiples vocabulary as the rest of this page. */}
        <HubOperatingMetrics />

        <div className="mt-8 mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
            Level 3 · Content attribution
          </div>
          <label className="grid gap-1 text-2xs font-medium uppercase tracking-wider text-muted-foreground">
            Attribution model
            <Select
              value={attributionModel}
              onValueChange={(value) => setAttributionModel(value as AttributionModel)}
            >
              <SelectTrigger className="h-8 w-44 text-xs normal-case tracking-normal text-foreground">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ATTRIBUTION_MODELS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {ATTRIBUTION_MODEL_LABELS[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>
        {/* Where did the money come from? Compact top-channels summary — same
            canonical paths as the per-content table below (never a second
            attribution engine), grouped by platform. "Explore Attribution →"
            deep-links to the master Attribution page on this same model. */}
        <RevenueBySource dash={dash} />
        <ContentRevenueTable dash={dash} />

        <div className="mt-8 mb-4 flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
          Level 4 · Funnel diagnostic
        </div>
        {/* What part of the funnel is working or leaking? Same real
            Views→Leads→Booked→Showed→Offers→Closed counts the page already
            computes, now in the canonical FunnelInstrument (clickable stages
            → real underlying records) plus one deterministic leak finding —
            no AI call, the same deriveCap/deriveWorking engine the rep
            dashboards use. */}
        <FunnelInstrument
          title="Views → Leads → Booked → Showed → Offers → Disqualified → Closed"
          subtitle={formatRangeLabel(range)}
          stages={funnelStages}
          onStageClick={(i) =>
            // Disqualified (index 5) has no adjacent-stage conversion of its
            // own — it routes to the same canonical disqualifiedPanel below
            // (src/lib/disqualification.ts) that drives its stage value,
            // rather than the sequential funnel-record resolution every
            // other stage uses.
            setHubSelected(i === 5 ? { kind: "disqualified" } : { kind: "funnel", index: i })
          }
        />
        <div className="mt-3 rounded-lg border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            <AlertTriangle className="h-3.5 w-3.5 text-spectrum-mid" /> Largest funnel leak
          </div>
          {leakCap ? (
            <>
              <p
                className={cn(
                  "mt-2 text-sm",
                  leakCap.status === "insufficient_data"
                    ? "italic text-muted-foreground"
                    : "text-foreground",
                )}
              >
                {leakCapIndex != null
                  ? `Largest leak: ${capStages[leakCapIndex - 1]?.label} → ${capStages[leakCapIndex]?.label}. `
                  : ""}
                {leakCap.sentence}
              </p>
              {leakCap.status === "ok" && leakAction && (
                <p className="mt-2 text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">Recommended: </span>
                  {leakAction}
                </p>
              )}
            </>
          ) : (
            <p className="mt-2 text-sm italic text-muted-foreground">
              Revenue impact unavailable — insufficient connected data.
            </p>
          )}
        </div>

        <div className="mt-8 mb-4 flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
          Executive insights
        </div>
        {/* What requires attention? A small, honest list — never a recreation
            of the removed Action & Intelligence section. Deterministic rules
            over already-computed real numbers (funnel leak, pace-vs-target),
            never a generic AI claim; "All clear" when nothing qualifies. */}
        <ExecutiveInsights
          leakIndex={leakIndex}
          funnelStages={funnelStages}
          targetProgress={targetProgress}
          fmtMoney={money}
        />

        <div className="mt-8 mb-4 flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
          Best periods
        </div>
        {/* All-time ranking of months / weeks / days by one metric. Ignores
            the top-bar date range on purpose: it ranks the whole history. */}
        <PeriodLeaderboard dash={dash} />

        <div className="mt-8 mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
            Team efficiency
          </div>
          {lbData?.fxIncomplete && (
            <div className="text-3xs text-amber-400/90">
              Some non-USD rows excluded — FX incomplete
            </div>
          )}
        </div>
        {/* Leaderboards — RepLeaderboard + metric-selector, same component and
            pattern the rep dashboards already use. Closers rank by Closes /
            Cash Collected / Revenue Generated; Setters by Sets / Cash
            Collected / Revenue Generated (Part 7). Preserved as-is — not part
            of the Level 3/4 reconstruction, just renumbered out of the way
            since Level 4 now means the funnel diagnostic. */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <RepLeaderboard
            titlePrefix="Top closers"
            metrics={HUB_CLOSER_METRICS}
            metricKey={closerMetric}
            onMetricChange={setCloserMetric}
            people={lbData?.closers ?? []}
            emptyLabel="No closers in range."
            dateRange={lbRange}
            onDateRangeChange={setLbOverride}
            overridden={!!lbOverride}
            onResetRange={() => setLbOverride(null)}
          />
          <RepLeaderboard
            titlePrefix="Top setters"
            metrics={HUB_SETTER_METRICS}
            metricKey={setterMetric}
            onMetricChange={setSetterMetric}
            people={lbData?.setters ?? []}
            emptyLabel="No setters in range."
            dateRange={lbRange}
            onDateRangeChange={setLbOverride}
            overridden={!!lbOverride}
            onResetRange={() => setLbOverride(null)}
          />
        </div>

        {/* Level 5 Action and Intelligence is intentionally removed per product specification. */}
      </div>
      {funnelPanel && (
        <MetricDetailPanel
          open={hubSelected?.kind === "funnel"}
          onOpenChange={(v) => !v && setHubSelected(null)}
          title={funnelPanel.title}
          subtitle={funnelPanel.subtitle}
          columns={funnelPanel.columns}
          rows={funnelPanel.rows}
          rowKey={funnelPanel.rowKey}
          cap={funnelPanel.cap}
          working={funnelPanel.working}
          emptyRowsLabel={funnelPanel.emptyRowsLabel}
        />
      )}
      {attributionPanel && (
        <MetricDetailPanel
          open={hubSelected?.kind === "attribution"}
          onOpenChange={(v) => !v && setHubSelected(null)}
          title={attributionPanel.title}
          subtitle={attributionPanel.subtitle}
          columns={attributionPanel.columns}
          rows={attributionPanel.rows}
          rowKey={attributionPanel.rowKey}
          cap={attributionPanel.cap}
          working={attributionPanel.working}
          emptyRowsLabel={attributionPanel.emptyRowsLabel}
        />
      )}
      {disqualifiedPanel && (
        <MetricDetailPanel
          open={hubSelected?.kind === "disqualified"}
          onOpenChange={(v) => !v && setHubSelected(null)}
          title={disqualifiedPanel.title}
          subtitle={disqualifiedPanel.subtitle}
          columns={disqualifiedPanel.columns}
          rows={disqualifiedPanel.rows}
          rowKey={disqualifiedPanel.rowKey}
          cap={disqualifiedPanel.cap}
          working={disqualifiedPanel.working}
          emptyRowsLabel={disqualifiedPanel.emptyRowsLabel}
        />
      )}
    </>
  );
}
