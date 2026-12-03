import { TopBar } from "@/components/app-sidebar";
import { Activity as ActivityIcon, MessageCircle, PhoneIncoming } from "lucide-react";
import { ALL_MEMBERS } from "@/components/team-member-filter";
import { HeatmapGrid } from "@/components/heatmap-grid";
import { RepLeaderboard } from "@/components/rep-leaderboard";
import { PageHero } from "@/components/page-hero";
import { OperationalWorkflowPanel } from "@/components/operational-workflow-panel";
import { DialerFollowUpRows } from "@/components/dialer-followup-list";
import { KpiTargetCard } from "@/components/kpi-target-card";
import { pct, type Props } from "@/components/activity/activity-shared";
import { useActivityModule } from "@/components/activity/use-activity-module";
import { ActivityToolbar } from "@/components/activity/activity-toolbar";
import { SetterReplyBand } from "@/components/activity/setter-reply-band";
import { DialerSpeedToLead } from "@/components/activity/dialer-speed-to-lead";
import { DialerActiveLeads } from "@/components/activity/dialer-active-leads";
import { ActivityAttributionTable } from "@/components/activity/activity-attribution-table";
import { ActivityDeepDiveTabs } from "@/components/activity/activity-deep-dive-tabs";
import { ActivityInputLog } from "@/components/activity/activity-input-log";

export type { ActivityRole } from "@/components/activity/activity-shared";

export function ActivityModule({ role, title, subtitle }: Props) {
  const p = useActivityModule({ role, title, subtitle });
  const {
    orgId,
    devBypass,
    demoMode,
    money,
    member,
    isDialer,
    lbMetric,
    setLbMetric,
    lbOverride,
    setLbOverride,
    lbRange,
    lbMetrics,
    memberTargetCards,
    inboundDms,
    dials,
    conns,
    contacted,
    linksSent,
    qualified,
    sets,
    onCalendar,
    closes,
    cashCents,
    lbPeople,
    activityHeatmap,
    activeReps,
    metricsBlocks,
  } = p;

  return (
    <>
      <TopBar title={title} subtitle={subtitle} showDateRange hero={false} />
      <div className="p-6 space-y-4">
        {/* Summary hero moved to the top of the page (was buried below Speed
            to Lead / Active Leads for the Dialer role) so it appears first,
            matching DM Setter/Closer's own placement. */}
        <PageHero
          icon={
            isDialer ? <PhoneIncoming className="h-5 w-5" /> : <MessageCircle className="h-5 w-5" />
          }
          eyebrow="Rep Efficiency"
          title={title}
          subtitle={subtitle}
          status={
            isDialer
              ? [
                  { label: `${activeReps} active dialers`, tone: "default" },
                  {
                    label: `${pct(conns, dials)} pick-up rate`,
                    tone: dials ? (conns / dials >= 0.3 ? "success" : "warning") : "default",
                  },
                ]
              : [
                  { label: `${activeReps} active setters`, tone: "default" },
                  {
                    label: `${pct(sets, qualified)} set rate`,
                    tone: qualified ? (sets / qualified >= 0.3 ? "success" : "warning") : "default",
                  },
                ]
          }
        />
        <ActivityToolbar p={p} />
        {metricsBlocks.top}
        <SetterReplyBand p={p} />
        <DialerSpeedToLead p={p} />
        <DialerActiveLeads p={p} />
        <OperationalWorkflowPanel
          role={role}
          inboundCount={isDialer ? contacted : (inboundDms ?? 0)}
          qualified={qualified}
          sets={sets}
          booked={onCalendar}
          closes={closes}
          cashLabel={money(cashCents)}
          linksSent={linksSent}
          connectorAvailable={false}
        />
        <ActivityAttributionTable p={p} />
        {/* Who needs a callback and when — always visible, not just inside
            the Log Callback drawer. */}
        {isDialer && orgId && (
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider">
              <PhoneIncoming className="h-3.5 w-3.5 text-accent" />
              Upcoming Follow-ups
            </div>
            <DialerFollowUpRows orgId={orgId} devBypass={devBypass} />
          </div>
        )}
        {/* Log a Callback — extracted to a shared component (also used
            standalone on Home) so the dialer's own callback list, lead
            search, and mutations aren't duplicated here. */}
        {/* Leaderboard with metric selector + independent date range (Part C3) + spectrum activity heatmap (Part C4) */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <RepLeaderboard
            titlePrefix={isDialer ? "Dialer leaderboard" : "Setter leaderboard"}
            metrics={lbMetrics}
            metricKey={lbMetric}
            onMetricChange={setLbMetric}
            people={lbPeople}
            emptyLabel={
              demoMode
                ? "Demo data not connected for this leaderboard."
                : `No ${isDialer ? "dialers" : "setters"} in range.`
            }
            dateRange={lbRange}
            onDateRangeChange={setLbOverride}
            overridden={!!lbOverride}
            onResetRange={() => setLbOverride(null)}
          />

          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider mb-3">
              <ActivityIcon className="h-3.5 w-3.5 text-accent" />
              {isDialer
                ? "Dialer activity heatmap · dials by weekday"
                : "Setter activity heatmap · DMs sent by weekday"}
            </div>
            <HeatmapGrid
              rowLabels={activityHeatmap.rows}
              colLabels={activityHeatmap.cols}
              data={activityHeatmap.data}
              valueFmt={(v) => (isDialer ? `${v} dials` : `${v} DMs`)}
              variant="spectrum"
            />
          </div>
        </div>

        {member !== ALL_MEMBERS && (
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-['']">
              {member} · Targets
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {memberTargetCards.map((c) => (
                <KpiTargetCard
                  key={c.key}
                  label={c.label}
                  progress={c.progress}
                  onClick={() =>
                    document
                      .getElementById("rep-activity-log")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }
                />
              ))}
            </div>
          </div>
        )}

        {metricsBlocks.secondary}

        {/* Insights row: Objection frequency + Momentum + Scorecard */}
        <ActivityDeepDiveTabs p={p} />

        {/* Activity Log */}
        <div id="rep-activity-log" />
        <ActivityInputLog p={p} />
      </div>
    </>
  );
}
