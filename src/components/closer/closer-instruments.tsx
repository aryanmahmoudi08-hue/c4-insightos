import { Link } from "@tanstack/react-router";
import { hasPlanAnswer, isPifClose } from "@/lib/pif-rate";
import { callsBookedTotal } from "@/lib/call-booking-metrics";
import { evaluateAttributionEvidence } from "@/lib/acquisition";
import { normalizeCloserDisposition } from "@/lib/operating-workflows";
import { AttributionEvidencePanel } from "@/components/attribution-evidence-panel";
import { Trophy, Activity as ActivityIcon } from "lucide-react";
import { ALL_MEMBERS } from "@/components/team-member-filter";
import { FunnelInstrument } from "@/components/funnel-instrument";
import { MoneyInstrument, type MoneyPoint } from "@/components/money-instrument";
import { KpiBand, type KpiBandItem } from "@/components/kpi-band";
import { RateSmallMultiples, type RateChartSpec } from "@/components/rate-small-multiples";
import { MetricDetailPanel, type DetailColumn } from "@/components/metric-detail-panel";
import {
  seriesRatePoints,
  seriesRatioPoints,
  pctDelta,
  formatRangeLabel,
  rateDelta,
} from "@/lib/trend";
import { objectionCategoryLabel, OTHER_OBJECTION_VALUE } from "@/lib/objection-taxonomy";
import { followUpTypeLabel } from "@/lib/eod-reports";
import {
  deriveCap,
  deriveWorking,
  deriveMoneyCap,
  deriveMoneyWorking,
  type FunnelStage,
} from "@/lib/funnel-derivation";
import { HeatmapGrid } from "@/components/heatmap-grid";
import { RepLeaderboard } from "@/components/rep-leaderboard";
import { normalizeSocialPlatform } from "@/lib/social-platform";
import { GlassTableShell } from "@/components/glass-table";
import { EmptyState } from "@/components/empty-state";
import { CHIP_TONE_CLASSES } from "@/components/ui/badge";
import { Clock3 } from "lucide-react";
import { VerifiedCashStrip } from "@/components/rep-cash";
import { pct, fmtN0, STATUS_LABEL } from "./closer-shared";
import { CoachingPanel } from "./coaching-panel";
import type { CloserPageState } from "./use-closer-page";

/** The page's main read: funnel, leaderboard, rates, cash and pipeline instruments. */
export function CloserInstruments({ p }: { p: CloserPageState }) {
  const {
    orgId,
    commissions,
    closerPayout,
    demoMode,
    fmtMoney,
    closerMetrics,
    selected,
    setSelected,
    minCapSample,
    range,
    member,
    platformFilter,
    lbMetric,
    setLbMetric,
    lbOverride,
    setLbOverride,
    lbRange,
    lbPeople,
    volume,
    prevVolume,
    list,
    setBooked,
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
    avgCallDurationSeconds,
    avgTalkSeconds,
    avgTalkListenRatioPct,
    callPayments,
    paymentQualityStats,
    coachingReviewCount,
    closerLifecyclePath,
    revenueSourceMix,
    avgCashPerBooked,
    avgCashPerShowed,
    avgCashPerClosed,
    prevDqCount,
    prevSetBooked,
    prevOnCalendar,
    prevShowed,
    prevOffers,
    prevClosed,
    prevCashCents,
    prevRevCents,
    prevAvgCashPerClosed,
    heroSeries,
    scorecard,
    activityHeatmap,
    requestedFollowUpDate,
    followUps,
    overdueFollowUps,
    activeFollowUpsCount,
    dealsExpectedToClose,
    noShowRecovery,
  } = p;
  return (
    <>
      {(() => {
        const closeStages: FunnelStage[] = [
          { key: "oncal", label: "Calls on Calendar", value: onCalendar, spectrum: "mid" },
          { key: "showed", label: "Showed", value: showed, spectrum: "mid" },
          { key: "offers", label: "Offers Made", value: offers, spectrum: "mid" },
          { key: "closes", label: "Closes", value: closes, spectrum: "hot" },
        ];
        const prevCloseStages: FunnelStage[] = [
          { key: "oncal", label: "Calls on Calendar", value: prevOnCalendar, spectrum: "mid" },
          { key: "showed", label: "Showed", value: prevShowed, spectrum: "mid" },
          { key: "offers", label: "Offers Made", value: prevOffers, spectrum: "mid" },
          { key: "closes", label: "Closes", value: prevClosed, spectrum: "hot" },
        ];
        const payoutPct = closerPayout?.pct;
        const payoutCents = closerPayout?.totalCents;
        const payoutDetail = closerPayout?.selfSetCents
          ? `incl. ${fmtMoney(closerPayout.selfSetCents)} setter share on self-set calls`
          : undefined;

        type CallRow = (typeof list)[number];
        const stageFilter = (kind: string) => (c: CallRow) => {
          if (kind === "showed") return !!c.showed;
          if (kind === "offers") return !!c.offer_made;
          if (kind === "closes") return !!(c.closed || c.status === "closed");
          if (kind === "cash") return (c.cash_collected_cents ?? 0) > 0;
          if (kind === "revenue") return (c.contract_value_cents ?? 0) > 0;
          return true;
        };
        const callRowsFor = (kind: string): CallRow[] => {
          const filtered = list.filter(stageFilter(kind));
          return [...filtered]
            .sort((a, b) => {
              if (kind === "cash") {
                return (b.cash_collected_cents ?? 0) - (a.cash_collected_cents ?? 0);
              }
              if (kind === "revenue") {
                return (b.contract_value_cents ?? 0) - (a.contract_value_cents ?? 0);
              }
              return String(b.scheduled_for ?? "").localeCompare(String(a.scheduled_for ?? ""));
            })
            .slice(0, 50);
        };
        // Close-stage KPI cards that share a funnel index (0=oncal,
        // 1=showed, 2=offers, 3=closes) but each need their own title and
        // value column instead of the funnel-stage fallback's generic "✓"
        // (item 2 — a clicked card must show the data that actually
        // produced IT, not just its stage's raw membership).
        const CLOSE_METRIC_OVERRIDES: Record<
          string,
          { title: string; label: string; render: (c: CallRow) => React.ReactNode }
        > = {
          avgContractValue: {
            title: "Avg Contract Value",
            label: "Contract value",
            render: (c) => fmtMoney(c.contract_value_cents ?? 0),
          },
          avgCashPerBooked: {
            title: "Avg Cash / Booked",
            label: "Cash collected",
            render: (c) => fmtMoney(c.cash_collected_cents ?? 0),
          },
          avgCashPerShowed: {
            title: "Avg Cash / Showed",
            label: "Cash collected",
            render: (c) => fmtMoney(c.cash_collected_cents ?? 0),
          },
          avgCashPerClosed: {
            title: "Avg Cash / Closed",
            label: "Cash collected",
            render: (c) => fmtMoney(c.cash_collected_cents ?? 0),
          },
          closeRate: { title: "Close Rate", label: "Closed", render: () => "✓" },
          offerToCloseRate: {
            title: "Offer → Close Rate",
            label: "Closed",
            render: () => "✓",
          },
          showRate: { title: "Show Rate", label: "Showed", render: () => "✓" },
          offerRate: { title: "Offer Rate", label: "Offer made", render: () => "✓" },
        };
        const callColumns = (
          label: string,
          render: (c: CallRow) => React.ReactNode,
        ): DetailColumn<CallRow>[] => [
          { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
          {
            key: "date",
            label: "Date",
            render: (c) => (c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—"),
          },
          {
            key: "lead",
            label: "Lead",
            render: (c) => c.lead_email ?? c.leads?.full_name ?? "—",
          },
          {
            key: "status",
            label: "Status",
            render: (c) =>
              STATUS_LABEL[c.status] ??
              normalizeCloserDisposition(c.status, c.closed, c.offer_made),
          },
          { key: "value", label, align: "right", render },
          {
            key: "evidence",
            label: "Attribution evidence",
            render: (c) => {
              const leadEvidenceKey = c.leads?.email ?? c.lead_email ?? null;
              const evidence = evaluateAttributionEvidence({
                model: "booking_source",
                supportingEvents: ["call"],
                knownTouchpoints: leadEvidenceKey ? 1 : 0,
                sampleSize: 1,
                directOutcomeLinked: !!leadEvidenceKey,
                drilldownKey: leadEvidenceKey ?? c.id,
              });
              return <AttributionEvidencePanel evidence={evidence} title="Evidence" compact />;
            },
          },
        ];

        let panel: {
          title: string;
          columns: DetailColumn<CallRow>[];
          rows: CallRow[];
          cap: ReturnType<typeof deriveCap>;
          working: ReturnType<typeof deriveWorking>;
        } | null = null;
        if (selected?.kind === "money") {
          if (selected.metric === "revenue") {
            const avgRevPerClosed = closes ? revCents / closes : 0;
            const prevAvgRevPerClosed = prevClosed ? prevRevCents / prevClosed : 0;
            panel = {
              title: "Revenue Generated",
              columns: callColumns("Revenue", (c) => fmtMoney(c.contract_value_cents ?? 0)),
              rows: callRowsFor("revenue"),
              cap: deriveMoneyCap(
                closes,
                avgRevPerClosed,
                revCents,
                minCapSample,
                fmtMoney,
                "Revenue Generated",
              ),
              working: deriveMoneyWorking(
                avgRevPerClosed,
                prevAvgRevPerClosed,
                closes,
                prevClosed,
                minCapSample,
                fmtMoney,
                "revenue",
              ),
            };
          } else if (selected.metric === "cashRate") {
            panel = {
              title: "Cash Collection Rate",
              columns: callColumns(
                "Cash / Contract",
                (c) =>
                  `${fmtMoney(c.cash_collected_cents ?? 0)} / ${fmtMoney(c.contract_value_cents ?? 0)}`,
              ),
              rows: callRowsFor("cash"),
              cap: {
                status: "insufficient_data",
                sentence:
                  "A ratio of Cash Collected ÷ Revenue Generated, not a funnel stage — no prior-stage constraint to derive.",
              },
              working: {
                status: "insufficient_data",
                sentence:
                  "A ratio of two other metrics — no prior-period comparison to derive on its own.",
              },
            };
          } else {
            panel = {
              title: "Cash Collected",
              columns: callColumns("Cash", (c) => fmtMoney(c.cash_collected_cents ?? 0)),
              rows: callRowsFor("cash"),
              cap: deriveMoneyCap(closes, avgCashPerClosed, cashCents, minCapSample, fmtMoney),
              working: deriveMoneyWorking(
                avgCashPerClosed,
                prevAvgCashPerClosed,
                closes,
                prevClosed,
                minCapSample,
                fmtMoney,
              ),
            };
          }
        } else if (selected?.kind === "pipeline" && selected.index === 0) {
          // A pipeline snapshot, not a funnel conversion stage — there's no
          // adjacent-stage constraint to derive "what's capping it" from,
          // so both come back honestly "insufficient_data" rather than
          // forcing a funnel-shaped narrative onto a metric that isn't one.
          panel = {
            title: `Deals Expected to Close (${formatRangeLabel(range)})`,
            columns: callColumns("Scheduled for", (c) =>
              c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—",
            ),
            rows: dealsExpectedToClose,
            cap: {
              status: "insufficient_data",
              sentence:
                "This is a pipeline snapshot, not a funnel stage — no prior-stage constraint to derive.",
            },
            working: {
              status: "insufficient_data",
              sentence:
                "This is a pipeline snapshot, not a funnel stage — no prior-period comparison to derive.",
            },
          };
        } else if (selected?.kind === "pipeline" && selected.index === 1) {
          // Overdue Follow-ups (the closest existing analog to "Overdue
          // Payments" — there's no overdue-payment concept in this
          // schema). Real record-level drilldown, not a placeholder.
          // Follow-up-specific columns appended to the shared base set —
          // this is the existing detail drawer, reused rather than a new
          // one, per-row secondary detail (reason, amount pitched,
          // notes) belongs here, not crammed into the dense pipeline
          // table below.
          panel = {
            title: "Overdue Follow-ups (requested follow-up date has passed)",
            columns: [
              ...callColumns("Requested follow-up", (c) => {
                const due = requestedFollowUpDate(c);
                return due
                  ? new Date(due).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })
                  : "—";
              }),
              {
                key: "followup_type",
                label: "Type",
                render: (c) => followUpTypeLabel(c.eod_lead_status) ?? "—",
              },
              {
                key: "followup_reason",
                label: "Reason",
                render: (c) =>
                  c.followup_reason
                    ? c.followup_reason === OTHER_OBJECTION_VALUE && c.followup_reason_other
                      ? `${objectionCategoryLabel(c.followup_reason)} (${c.followup_reason_other})`
                      : objectionCategoryLabel(c.followup_reason)
                    : "—",
              },
              {
                key: "followup_amount",
                label: "Pitched",
                align: "right",
                render: (c) =>
                  c.followup_amount_pitched_cents
                    ? "$" + (c.followup_amount_pitched_cents / 100).toLocaleString()
                    : "—",
              },
              {
                key: "followup_notes",
                label: "Notes",
                render: (c) => c.followup_notes || "—",
              },
            ],
            rows: overdueFollowUps,
            cap: {
              status: "insufficient_data",
              sentence:
                "A pipeline snapshot, not a funnel stage — no prior-stage constraint to derive.",
            },
            working: {
              status: "insufficient_data",
              sentence:
                "A pipeline snapshot, not a funnel stage — no prior-period comparison to derive.",
            },
          };
        } else if (selected?.kind === "noshow") {
          // Rate-based metrics show numerator AND denominator records
          // together (a "Recovered" column on the full no-show set, or a
          // "Closed" column on the recovered set) so the rate's arithmetic
          // is visible, not just its result.
          const followUpFor = (c: CallRow) => list.find((c2) => c2.recovered_from_call_id === c.id);
          const leadOf = (c: CallRow) => c.lead_email ?? c.leads?.full_name ?? "—";
          const dateOf = (c: CallRow) =>
            c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—";
          if (selected.index === 0) {
            panel = {
              title: "No-shows in range",
              columns: [
                { key: "lead", label: "Lead", render: leadOf },
                { key: "date", label: "No-show date", render: dateOf },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                {
                  key: "recovered",
                  label: "Recovered",
                  render: (c) => (followUpFor(c) ? "Yes" : "No"),
                },
              ],
              rows: noShowRecovery.noShows,
              cap: {
                status: "insufficient_data",
                sentence: "A raw count, not a funnel stage — no prior-stage constraint to derive.",
              },
              working: {
                status: "insufficient_data",
                sentence: "A raw count, not a funnel stage — no prior-period comparison to derive.",
              },
            };
          } else if (selected.index === 1) {
            panel = {
              title: `Recovered Show Rate (${noShowRecovery.recovered.length} of ${noShowRecovery.noShows.length})`,
              columns: [
                { key: "lead", label: "Lead", render: leadOf },
                { key: "date", label: "Original no-show", render: dateOf },
                {
                  key: "rescheduled",
                  label: "Rescheduled to",
                  render: (c) => {
                    const f = followUpFor(c);
                    return f?.scheduled_for ? new Date(f.scheduled_for).toLocaleDateString() : "—";
                  },
                },
                {
                  key: "showed",
                  label: "Showed on reschedule",
                  render: (c) => (followUpFor(c)?.showed ? "Yes" : followUpFor(c) ? "No" : "—"),
                },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                {
                  key: "outcome",
                  label: "Outcome",
                  render: (c) => {
                    const f = followUpFor(c);
                    if (!f) return "Not recovered";
                    return (
                      STATUS_LABEL[f.status] ??
                      normalizeCloserDisposition(f.status, f.closed, f.offer_made)
                    );
                  },
                },
              ],
              rows: noShowRecovery.noShows,
              cap: {
                status: "insufficient_data",
                sentence:
                  "A recovery rate, not a funnel stage — no prior-stage constraint to derive.",
              },
              working: {
                status: "insufficient_data",
                sentence:
                  "A recovery rate, not a funnel stage — no prior-period comparison to derive.",
              },
            };
          } else if (selected.index === 2) {
            panel = {
              title: `Recovered Close Rate (${noShowRecovery.recoveredClosed.length} of ${noShowRecovery.recovered.length})`,
              columns: [
                { key: "lead", label: "Lead", render: leadOf },
                { key: "date", label: "Recovered appointment", render: dateOf },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                {
                  key: "offer",
                  label: "Offer made",
                  render: (c) => (c.offer_made ? "Yes" : "No"),
                },
                { key: "closed", label: "Closed", render: (c) => (c.closed ? "Yes" : "No") },
                {
                  key: "cash",
                  label: "Cash",
                  align: "right",
                  render: (c) => fmtMoney(c.cash_collected_cents ?? 0),
                },
              ],
              rows: noShowRecovery.recovered,
              cap: {
                status: "insufficient_data",
                sentence:
                  "A recovery rate, not a funnel stage — no prior-stage constraint to derive.",
              },
              working: {
                status: "insufficient_data",
                sentence:
                  "A recovery rate, not a funnel stage — no prior-period comparison to derive.",
              },
            };
          } else {
            panel = {
              title: `No-shows Rebooked (${noShowRecovery.rebookedCount} of ${noShowRecovery.noShowCount})`,
              columns: [
                { key: "lead", label: "Lead", render: leadOf },
                { key: "date", label: "Original no-show", render: dateOf },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                {
                  key: "rescheduled",
                  label: "Rescheduled to",
                  render: (c) => {
                    const f = followUpFor(c);
                    return f?.scheduled_for ? new Date(f.scheduled_for).toLocaleDateString() : "—";
                  },
                },
                {
                  key: "showed",
                  label: "Showed on reschedule",
                  render: (c) => (followUpFor(c)?.showed ? "Yes" : followUpFor(c) ? "No" : "—"),
                },
              ],
              rows: noShowRecovery.rebooked,
              cap: {
                status: "insufficient_data",
                sentence: "A raw count, not a funnel stage — no prior-stage constraint to derive.",
              },
              working: {
                status: "insufficient_data",
                sentence: "A raw count, not a funnel stage — no prior-period comparison to derive.",
              },
            };
          }
        } else if (selected?.kind === "attribution") {
          const stageRowsFor = (key: string): CallRow[] => {
            if (key === "channel") {
              if (selected.sourceValue) {
                return list.filter(
                  (c) => normalizeSocialPlatform(c.source_platform) === selected.sourceValue,
                );
              }
              return list.filter((c) => c.source_platform);
            }
            if (key === "campaign")
              return list.filter((c) => c.source_campaign || c.source_content_id);
            if (key === "capture") return list.filter((c) => c.source_format);
            if (key === "setter") return list.filter((c) => c.setter_id);
            if (key === "booked") return list;
            if (key === "offer") return list.filter((c) => c.offer_made);
            if (key === "payment") return list.filter((c) => c.payment_plan === true);
            if (key === "cash") return list.filter((c) => (c.cash_collected_cents ?? 0) > 0);
            return [];
          };
          const attrColumnFor = (key: string): DetailColumn<CallRow> => {
            if (key === "channel")
              return { key: "value", label: "Channel", render: (c) => c.source_platform ?? "—" };
            if (key === "campaign")
              return {
                key: "value",
                label: "Campaign / content",
                render: (c) => c.source_campaign ?? c.source_content_id ?? "—",
              };
            if (key === "capture")
              return {
                key: "value",
                label: "Capture format",
                render: (c) => c.source_format ?? "—",
              };
            if (key === "setter")
              return {
                key: "value",
                label: "Setter / dialer",
                render: (c) => (c.setter_id ? `Rep ${c.setter_id.slice(0, 8)}` : "—"),
              };
            if (key === "offer") return { key: "value", label: "Offer made", render: () => "✓" };
            if (key === "payment")
              return { key: "value", label: "Payment plan", render: () => "✓" };
            if (key === "cash")
              return {
                key: "value",
                label: "Cash",
                align: "right",
                render: (c) => fmtMoney(c.cash_collected_cents ?? 0),
              };
            return { key: "value", label: "Booked", render: () => "✓" };
          };
          // "channel" no longer lives in `stages` (Priority 5: it's now the
          // real per-platform `sources` breakdown merging into stages[0]
          // instead of one flat aggregate count) — synthesize its label so
          // clicking a source node still opens a real, correctly-titled panel.
          const stageMeta =
            selected.stageKey === "channel"
              ? { key: "channel", label: "Original Channel" }
              : closerLifecyclePath[0].stages.find((s) => s.key === selected.stageKey);
          panel = stageMeta
            ? {
                title: selected.sourceValue
                  ? `${stageMeta.label}: ${selected.sourceValue}`
                  : stageMeta.label,
                columns: [
                  { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                  {
                    key: "date",
                    label: "Date",
                    render: (c) =>
                      c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—",
                  },
                  {
                    key: "lead",
                    label: "Lead",
                    render: (c) => c.lead_email ?? c.leads?.full_name ?? "—",
                  },
                  attrColumnFor(selected.stageKey),
                ],
                rows: stageRowsFor(selected.stageKey).slice(0, 50),
                cap: {
                  status: "insufficient_data",
                  sentence: `Reads the same ${range.label.toLowerCase()} call set along the ${stageMeta.label.toLowerCase()} axis — not a funnel stage, so no prior-stage constraint to derive.`,
                },
                working: {
                  status: "insufficient_data",
                  sentence:
                    "An attribution-lifecycle read of these calls, not a funnel stage — no prior-period comparison to derive.",
                },
              }
            : null;
        } else if (selected?.kind === "disposition") {
          const rows =
            selected.source === "status"
              ? list.filter(
                  (c) =>
                    normalizeCloserDisposition(c.status, c.closed, c.offer_made) === selected.value,
                )
              : list.filter((c) =>
                  selected.value === "not_logged"
                    ? !c.disposition
                    : c.disposition === selected.value,
                );
          panel = {
            title: `Disposition: ${selected.label}`,
            columns: [
              { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
              {
                key: "date",
                label: "Date",
                render: (c) =>
                  c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—",
              },
              {
                key: "lead",
                label: "Lead",
                render: (c) => c.lead_email ?? c.leads?.full_name ?? "—",
              },
              {
                key: "status",
                label: "Status",
                render: (c) =>
                  STATUS_LABEL[c.status] ??
                  normalizeCloserDisposition(c.status, c.closed, c.offer_made),
              },
            ],
            rows,
            cap: {
              status: "insufficient_data",
              sentence:
                "A disposition breakdown, not a funnel stage — no prior-stage constraint to derive.",
            },
            working: {
              status: "insufficient_data",
              sentence:
                "A disposition breakdown, not a funnel stage — no prior-period comparison to derive.",
            },
          };
        } else if (selected?.kind === "payment") {
          const leadOfPayment = (c: CallRow) => c.lead_email ?? c.leads?.full_name ?? "—";
          const dateOfPayment = (c: CallRow) =>
            c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—";
          const noUpstream = {
            status: "insufficient_data" as const,
            sentence:
              "A payment-quality metric, not a funnel stage — no prior-stage constraint to derive.",
          };
          const noPriorPeriod = {
            status: "insufficient_data" as const,
            sentence:
              "A payment-quality metric, not a funnel stage — no prior-period comparison to derive.",
          };
          if (
            selected.metric === "deposits" ||
            selected.metric === "depositAmount" ||
            selected.metric === "averageDepositPct"
          ) {
            const rows = list.filter((c) => (c.deposit_cents ?? 0) > 0);
            panel = {
              title:
                selected.metric === "deposits"
                  ? "Deposits"
                  : selected.metric === "depositAmount"
                    ? "Deposit Amount"
                    : "Avg Deposit %",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
                {
                  key: "deposit",
                  label: "Deposit",
                  align: "right",
                  render: (c) => fmtMoney(c.deposit_cents ?? 0),
                },
                {
                  key: "contract",
                  label: "Contract Value",
                  align: "right",
                  render: (c) => fmtMoney(c.contract_value_cents ?? 0),
                },
              ],
              rows,
              cap: noUpstream,
              working: noPriorPeriod,
            };
          } else if (selected.metric === "depositConversion") {
            const rows = list.filter((c) => (c.deposit_cents ?? 0) > 0);
            panel = {
              title: "Deposit → Close",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
                { key: "closed", label: "Closed", render: (c) => (c.closed ? "Yes" : "No") },
              ],
              rows,
              cap: noUpstream,
              working: noPriorPeriod,
            };
          } else if (selected.metric === "pifRate") {
            panel = {
              title: "PIF Rate — closes and how they paid",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
                {
                  key: "paid",
                  label: "Paid",
                  render: (c) =>
                    !hasPlanAnswer(c)
                      ? "Not recorded (before Sep 23)"
                      : isPifClose(c)
                        ? "Paid in full"
                        : c.payment_plan
                          ? "Payment plan"
                          : "Deposit",
                },
                {
                  key: "contract",
                  label: "Contract Value",
                  align: "right",
                  render: (c) => fmtMoney(c.contract_value_cents ?? 0),
                },
              ],
              rows: list.filter((c) => c.closed === true),
              cap: noUpstream,
              working: noPriorPeriod,
            };
          } else if (selected.metric === "paymentPlanUptake") {
            panel = {
              title: "Payment Plan Uptake",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
                {
                  key: "contract",
                  label: "Contract Value",
                  align: "right",
                  render: (c) => fmtMoney(c.contract_value_cents ?? 0),
                },
              ],
              rows: list.filter((c) => c.payment_plan === true),
              cap: noUpstream,
              working: noPriorPeriod,
            };
          } else if (
            selected.metric === "onTimeRate" ||
            selected.metric === "failedPaymentRate" ||
            selected.metric === "failedPaymentCount"
          ) {
            const status = selected.metric === "onTimeRate" ? "paid" : "failed";
            const rows = list.filter((c) =>
              callPayments.some((p) => p.call_id === c.id && p.status === status),
            );
            panel = {
              title:
                selected.metric === "onTimeRate"
                  ? "Payment Success Rate"
                  : selected.metric === "failedPaymentCount"
                    ? "Failed Payments"
                    : "Failed / Default Rate",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
                {
                  key: "amount",
                  label: "Payment Amount",
                  align: "right",
                  render: (c) => {
                    const p = callPayments.find(
                      (pp) => pp.call_id === c.id && pp.status === status,
                    );
                    return fmtMoney(p?.amount_cents ?? 0);
                  },
                },
              ],
              rows,
              cap: noUpstream,
              working: noPriorPeriod,
            };
          } else if (selected.metric === "recoveredFailedPayments") {
            panel = {
              title: "Recovered Failed Payments (inferred)",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
              ],
              rows: list.filter((c) => paymentQualityStats.recoveredCallIds.includes(c.id)),
              cap: noUpstream,
              working: {
                status: "insufficient_data",
                sentence:
                  "Inferred from a later successful payment on the same call — not a direct retry record, so there's no prior-period comparison to derive.",
              },
            };
          } else if (selected.metric === "depositToFullPayment") {
            panel = {
              title: "Deposit → Full Payment",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
                {
                  key: "contract",
                  label: "Contract Value",
                  align: "right",
                  render: (c) => fmtMoney(c.contract_value_cents ?? 0),
                },
              ],
              rows: list.filter((c) => paymentQualityStats.depositedCallIds.includes(c.id)),
              cap: noUpstream,
              working: noPriorPeriod,
            };
          } else if (selected.metric === "futureScheduledCash") {
            panel = {
              title: "Future Scheduled Cash",
              columns: [
                { key: "lead", label: "Lead", render: leadOfPayment },
                { key: "closer", label: "Closer", render: (c) => c.closer_name ?? "—" },
                { key: "date", label: "Date", render: dateOfPayment },
                {
                  key: "contract",
                  label: "Contract Value",
                  align: "right",
                  render: (c) => fmtMoney(c.contract_value_cents ?? 0),
                },
              ],
              rows: list.filter((c) => paymentQualityStats.futureScheduledCallIds.includes(c.id)),
              cap: noUpstream,
              working: noPriorPeriod,
            };
          }
        } else if (selected && selected.kind === "close") {
          const stage = closeStages[selected.index];
          const kind = ["oncal", "showed", "offers", "closes"][selected.index];
          const override = selected.metric ? CLOSE_METRIC_OVERRIDES[selected.metric] : undefined;
          panel = stage
            ? {
                title: override?.title ?? stage.label,
                columns: callColumns(
                  override?.label ?? stage.label,
                  override?.render ?? (() => "✓"),
                ),
                rows: callRowsFor(kind),
                cap: deriveCap(closeStages, selected.index, minCapSample),
                working: deriveWorking(closeStages, prevCloseStages, minCapSample),
              }
            : null;
        }

        const moneySeries: MoneyPoint[] = heroSeries.map((p) => ({
          d: p.d,
          cash: Number(p.cash ?? 0),
          revenue: Number(p.revenue ?? 0),
        }));

        // Money-first (Priority 4): Cash Collected and Revenue lead the page,
        // followed by the two rate/derived money metrics, then core closing
        // activity (Closes/Shows/Offers) — replacing the old activity-first
        // order (oncal/showed/offers/closes/cash/revenue) that buried both
        // dollar figures behind four count tiles and a full section header.
        const cashRatePctNow = revCents ? (cashCents / revCents) * 100 : null;
        const prevCashRatePctNow = prevRevCents ? (prevCashCents / prevRevCents) * 100 : null;
        const avgContractValueCents = closes ? revCents / closes : null;
        const prevAvgContractValueCents = prevClosed ? prevRevCents / prevClosed : null;
        const kpiItems: KpiBandItem[] = [
          {
            key: "cash",
            label: "Cash Collected",
            value: moneyFxIncomplete
              ? `${fmtMoney(cashCents)} · FX incomplete`
              : fmtMoney(cashCents),
            spectrum: "hot",
            featured: true,
            emphasis: "strong",
            wide: true,
            deltaPct: pctDelta(cashCents, prevCashCents),
            priorValue: fmtMoney(prevCashCents),
            empty: cashCents === 0 && !moneyFxIncomplete,
            emptyHint: moneyFxIncomplete
              ? "Some non-USD rows couldn't be converted (no historical FX rate available) and are excluded from this total."
              : "Log a closed call with cash collected to see this populate.",
            onClick: () => setSelected({ kind: "money", metric: "cash" }),
          },
          {
            key: "revenue",
            label: "Revenue Generated",
            value: moneyFxIncomplete ? `${fmtMoney(revCents)} · FX incomplete` : fmtMoney(revCents),
            spectrum: "hot",
            featured: true,
            emphasis: "subtle",
            wide: true,
            deltaPct: pctDelta(revCents, prevRevCents),
            priorValue: fmtMoney(prevRevCents),
            empty: revCents === 0 && !moneyFxIncomplete,
            emptyHint: moneyFxIncomplete
              ? "Some non-USD rows couldn't be converted (no historical FX rate available) and are excluded from this total."
              : "Total contract value shows up once a deal closes.",
            onClick: () => setSelected({ kind: "money", metric: "revenue" }),
          },
          {
            key: "cashCollectionRate",
            label: "Cash Collection Rate",
            value: cashRatePctNow == null ? "—" : `${cashRatePctNow.toFixed(1)}%`,
            spectrum: "hot",
            featured: true,
            deltaPct:
              cashRatePctNow != null && prevCashRatePctNow != null
                ? pctDelta(cashRatePctNow, prevCashRatePctNow)
                : undefined,
            empty: cashRatePctNow == null,
            emptyHint: "Requires revenue on at least one closed call.",
            onClick: () => setSelected({ kind: "money", metric: "cashRate" }),
          },
          {
            key: "avgContractValue",
            label: "Avg Contract Value",
            value: avgContractValueCents == null ? "—" : fmtMoney(avgContractValueCents),
            spectrum: "hot",
            featured: true,
            deltaPct:
              avgContractValueCents != null && prevAvgContractValueCents != null
                ? pctDelta(avgContractValueCents, prevAvgContractValueCents)
                : undefined,
            empty: avgContractValueCents == null,
            emptyHint: "Revenue ÷ closes — needs at least one close in range.",
            onClick: () => setSelected({ kind: "close", index: 3, metric: "avgContractValue" }),
          },
          {
            key: "closes",
            label: "Closes",
            value: fmtN0(closes),
            spectrum: "hot",
            featured: true,
            deltaPct: pctDelta(closes, prevClosed),
            priorValue: fmtN0(prevClosed),
            empty: closes === 0,
            emptyHint: "No closes yet this range — they'll show up here.",
            onClick: () => setSelected({ kind: "close", index: 3 }),
          },
          {
            // Priority 2 (disqualification tracking) — canonical source is
            // `calls.status === "disqualified"`, the closer's own EOD/Log
            // Call selection (Lead Status "No Close"/"Bad Fit"/"DQ" or the
            // status dropdown's "DQ"), same value the Post-call disposition
            // mix below already reports as "Not Qualified". Clicking opens
            // that exact same drilldown — one canonical event, one place
            // it's ever filtered or counted.
            key: "disqualified",
            label: "Disqualified Leads",
            value: fmtN0(dqCount),
            spectrum: "mid",
            deltaPct: pctDelta(dqCount, prevDqCount),
            priorValue: fmtN0(prevDqCount),
            invert: true,
            empty: dqCount === 0,
            emptyHint: "No disqualified leads logged yet this range.",
            // Rate denominator = calls that showed, not total leads — a
            // closer only disqualifies a call that actually happened
            // (spec: the denominator must reflect the stage being
            // measured, never a blind ÷ total leads).
            supportingOverride: showed
              ? `${((dqCount / showed) * 100).toFixed(1)}% of ${fmtN0(showed)} shows · ${fmtN0(prevDqCount)} prior`
              : undefined,
            onClick: () =>
              setSelected({
                kind: "disposition",
                source: "status",
                value: "not_qualified",
                label: "Disqualified Leads",
              }),
          },
          // Bookings made in the range. Org-wide only: a synced booking
          // has no closer until someone takes the call, so a per-closer
          // filter would read 0 — the tile says so instead of lying.
          {
            key: "booked",
            label: "Calls Booked",
            value: useDayLogs ? fmtN0(callsBookedTotal(volume?.booked ?? 0, setBooked)) : "—",
            spectrum: "mid",
            deltaPct: useDayLogs
              ? pctDelta(
                  callsBookedTotal(volume?.booked ?? 0, setBooked),
                  callsBookedTotal(prevVolume?.booked ?? 0, prevSetBooked),
                )
              : undefined,
            priorValue: useDayLogs
              ? fmtN0(callsBookedTotal(prevVolume?.booked ?? 0, prevSetBooked))
              : undefined,
            empty: !useDayLogs,
            emptyHint: "Bookings are counted for the whole team, not per closer.",
          },
          {
            // Calls scheduled in the range — the denominator show rate and
            // the funnel below use. Relabelled from "Calls Booked", which it
            // never was: it counts calls by their scheduled date.
            key: "oncal",
            label: "On Calendar",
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
            emphasis: "subtle",
            deltaPct: pctDelta(showed, prevShowed),
            priorValue: fmtN0(prevShowed),
            empty: showed === 0,
            emptyHint: 'Mark a call as "Showed" when logging it to populate.',
            onClick: () => setSelected({ kind: "close", index: 1 }),
          },
          {
            key: "offers",
            label: "Offers Made",
            value: fmtN0(offers),
            spectrum: "mid",
            deltaPct: pctDelta(offers, prevOffers),
            priorValue: fmtN0(prevOffers),
            empty: offers === 0,
            emptyHint: 'Mark "Offer made" on a logged call to populate.',
            onClick: () => setSelected({ kind: "close", index: 2 }),
          },
        ];

        const showPct = onCalendar ? (showed / onCalendar) * 100 : null;
        const prevShowPct = prevOnCalendar ? (prevShowed / prevOnCalendar) * 100 : null;
        const offerPct = showed ? (offers / showed) * 100 : null;
        const prevOfferPct = prevShowed ? (prevOffers / prevShowed) * 100 : null;
        const offerToClosePct = offers ? (closes / offers) * 100 : null;
        const prevOfferToClosePct = prevOffers ? (prevClosed / prevOffers) * 100 : null;
        // Closes ÷ Showed — the sheet's "Average Close Rate." Distinct from
        // Offer → Close Rate: this skips the Offers stage entirely, so it
        // isn't an adjacent-stage conv% the funnel bars produce on their own.
        const closeRatePct = showed ? (closes / showed) * 100 : null;
        const prevCloseRatePct = prevShowed ? (prevClosed / prevShowed) * 100 : null;
        const cashRatePct = revCents ? (cashCents / revCents) * 100 : null;
        const cashRateDays = seriesRatePoints(heroSeries, "cash", "revenue");
        const acvDays = seriesRatioPoints(heroSeries, "revenue", "closed");

        const closerChartFields: Record<
          string,
          { values: number[]; labels: string[]; variant: "line" | "bar" }
        > = {
          oncal: {
            values: heroSeries.map((point) => Number(point.booked ?? 0)),
            labels: heroSeries.map((point) => point.d),
            variant: "bar",
          },
          showed: {
            values: heroSeries.map((point) => Number(point.showed ?? 0)),
            labels: heroSeries.map((point) => point.d),
            variant: "bar",
          },
          offers: {
            values: heroSeries.map((point) => Number(point.offers ?? 0)),
            labels: heroSeries.map((point) => point.d),
            variant: "bar",
          },
          closes: {
            values: heroSeries.map((point) => Number(point.closed ?? 0)),
            labels: heroSeries.map((point) => point.d),
            variant: "bar",
          },
          cash: {
            values: moneySeries.map((point) => Number(point.cash ?? 0)),
            labels: moneySeries.map((point) => point.d),
            variant: "line",
          },
          revenue: {
            values: moneySeries.map((point) => Number(point.revenue ?? 0)),
            labels: moneySeries.map((point) => point.d),
            variant: "line",
          },
          // Both of these are derived per-day from the same heroSeries the
          // tiles above plot, with the zero-denominator day dropped rather
          // than drawn as 0 — a day with no revenue has no collection
          // rate, and a day with no closes has no average deal size.
          // Days are therefore skipped, not zeroed, so the plotted shape
          // only ever covers days the metric actually existed on.
          cashCollectionRate: {
            values: cashRateDays.map((point) => point.pct),
            labels: cashRateDays.map((point) => point.d),
            variant: "line",
          },
          avgContractValue: {
            values: acvDays.map((point) => point.value),
            labels: acvDays.map((point) => point.d),
            variant: "line",
          },
        };
        const chartedKpiItems = kpiItems.map((item) => {
          const chart = closerChartFields[item.key];
          return chart
            ? {
                ...item,
                spark: chart.values,
                sparkLabels: chart.labels,
                sparkVariant: chart.variant,
              }
            : item;
        });

        const rateCharts: RateChartSpec[] = [
          {
            key: "showrate",
            label: "Show Rate",
            points: seriesRatePoints(heroSeries, "showed", "booked"),
            currentPct: showPct,
            deltaPct: rateDelta(showPct, prevShowPct),
            spectrum: "mid",
            onClick: () => setSelected({ kind: "close", index: 1, metric: "showRate" }),
          },
          {
            key: "offerrate",
            label: "Offer Rate",
            points: seriesRatePoints(heroSeries, "offers", "showed"),
            currentPct: offerPct,
            deltaPct: rateDelta(offerPct, prevOfferPct),
            spectrum: "mid",
            onClick: () => setSelected({ kind: "close", index: 2, metric: "offerRate" }),
          },
          {
            key: "closerate",
            label: "Close Rate",
            points: seriesRatePoints(heroSeries, "closed", "showed"),
            currentPct: closeRatePct,
            deltaPct: rateDelta(closeRatePct, prevCloseRatePct),
            spectrum: "hot",
            onClick: () => setSelected({ kind: "close", index: 3, metric: "closeRate" }),
          },
          {
            key: "offertoclose",
            label: "Offer → Close Rate",
            points: seriesRatePoints(heroSeries, "closed", "offers"),
            currentPct: offerToClosePct,
            deltaPct: rateDelta(offerToClosePct, prevOfferToClosePct),
            spectrum: "hot",
            onClick: () => setSelected({ kind: "close", index: 3, metric: "offerToCloseRate" }),
          },
        ];

        const sectionHeader = (label: string) => (
          <div className="mt-6 mb-1 flex items-center gap-2.5 text-2xs font-bold uppercase tracking-[0.14em] text-foreground before:h-3.5 before:w-[3px] before:shrink-0 before:rounded-full before:bg-accent before:content-[''] after:h-px after:min-w-4 after:flex-1 after:bg-border after:content-[''] first:mt-0">
            {label}
          </div>
        );

        return (
          <>
            {sectionHeader("A · Money & closing performance")}
            <VerifiedCashStrip role="closer" memberName={member === ALL_MEMBERS ? null : member} />
            <KpiBand items={chartedKpiItems} title="Closer · Key Metrics" />
            <MoneyInstrument
              series={moneySeries}
              payoutPct={payoutPct}
              payoutCents={payoutCents}
              payoutDetail={payoutDetail}
              cashRatePct={cashRatePct}
              onCashClick={() => setSelected({ kind: "money", metric: "cash" })}
              fmtMoney={fmtMoney}
            />
            <FunnelInstrument
              title="Close"
              subtitle="Booked → Closed"
              stages={closeStages}
              onStageClick={(i) => setSelected({ kind: "close", index: i })}
            />
            <RateSmallMultiples charts={rateCharts} />

            {sectionHeader("B · Payment quality")}
            <KpiBand
              title="Payment quality"
              items={[
                {
                  key: "avgCashBooked",
                  label: "Avg Cash / Booked",
                  value: fmtMoney(avgCashPerBooked),
                  spectrum: "mid",
                  empty: !avgCashPerBooked,
                  emptyHint: "No booked-call cash in this range.",
                  onClick: () =>
                    setSelected({ kind: "close", index: 0, metric: "avgCashPerBooked" }),
                },
                {
                  key: "avgCashShowed",
                  label: "Avg Cash / Showed",
                  value: fmtMoney(avgCashPerShowed),
                  spectrum: "mid",
                  empty: !avgCashPerShowed,
                  emptyHint: "No showed-call cash in this range.",
                  onClick: () =>
                    setSelected({ kind: "close", index: 1, metric: "avgCashPerShowed" }),
                },
                {
                  key: "avgCashClosed",
                  label: "Avg Cash / Closed",
                  value: fmtMoney(avgCashPerClosed),
                  spectrum: "hot",
                  empty: !avgCashPerClosed,
                  emptyHint: "No closed-call cash in this range.",
                  onClick: () =>
                    setSelected({ kind: "close", index: 3, metric: "avgCashPerClosed" }),
                },
                {
                  key: "deposits",
                  label: "Deposits",
                  value: depositCount.toLocaleString(),
                  spectrum: "hot",
                  empty: !depositCount,
                  emptyHint: "No deposits logged in this range.",
                  onClick: () => setSelected({ kind: "payment", metric: "deposits" }),
                },
                {
                  key: "depositAmount",
                  label: "Deposit Amount",
                  value: depositAmountCents ? fmtMoney(depositAmountCents) : "—",
                  spectrum: "hot",
                  empty: !depositAmountCents,
                  emptyHint: "No deposit amount logged in this range.",
                  onClick: () => setSelected({ kind: "payment", metric: "depositAmount" }),
                },
                {
                  key: "depositConversion",
                  label: "Deposit → Close",
                  value: depositConversionPct == null ? "—" : `${depositConversionPct.toFixed(1)}%`,
                  spectrum: "hot",
                  empty: depositConversionPct == null,
                  emptyHint: "Requires a closed call and a logged deposit.",
                  onClick: () => setSelected({ kind: "payment", metric: "depositConversion" }),
                },
                {
                  key: "averageDepositPct",
                  label: "Avg Deposit %",
                  value: averageDepositPct == null ? "—" : `${averageDepositPct.toFixed(1)}%`,
                  spectrum: "mid",
                  empty: averageDepositPct == null,
                  emptyHint: "Requires deposit and contract values.",
                  onClick: () => setSelected({ kind: "payment", metric: "averageDepositPct" }),
                },
                {
                  key: "paymentPlanUptake",
                  label: "Payment Plan Uptake",
                  value: list.length
                    ? `${((paymentPlanCount / list.length) * 100).toFixed(1)}%`
                    : "—",
                  spectrum: "mid",
                  empty: !list.length,
                  emptyHint: "No calls in this date range.",
                  onClick: () => setSelected({ kind: "payment", metric: "paymentPlanUptake" }),
                },
                {
                  key: "pifRate",
                  label: "PIF Rate",
                  value: pif.pct == null ? "—" : `${pif.pct.toFixed(1)}%`,
                  spectrum: "hot",
                  empty: pif.pct == null,
                  emptyHint: pif.unrecorded
                    ? `No closes with a recorded payment plan answer in this range (${pif.unrecorded} older ${pif.unrecorded === 1 ? "close predates" : "closes predate"} the question).`
                    : "No closes in this date range.",
                  supportingOverride:
                    pif.pct == null
                      ? undefined
                      : `${pif.pif} of ${pif.closes} closes paid in full${pif.unrecorded ? ` · ${pif.unrecorded} older not counted` : ""}`,
                  onClick: () => setSelected({ kind: "payment", metric: "pifRate" }),
                },
                {
                  key: "onTimeRate",
                  // Renamed from "On-Time Payment Rate" — payments has no
                  // due_date column anywhere in the schema, so this can
                  // only ever measure paid-vs-not, never genuine timing.
                  label: "Payment Success Rate",
                  value:
                    paymentQualityStats.onTimeRatePct == null
                      ? "Unavailable"
                      : `${paymentQualityStats.onTimeRatePct.toFixed(1)}%`,
                  spectrum: "mid",
                  empty: paymentQualityStats.onTimeRatePct == null,
                  emptyHint:
                    paymentQualityStats.onTimeRatePct == null
                      ? "No payment records for these calls yet."
                      : "Share of payments that came through, not pending/failed — not a due-date timing measure.",
                  onClick: () => setSelected({ kind: "payment", metric: "onTimeRate" }),
                },
                {
                  key: "failedPaymentRate",
                  label: "Failed / Default Rate",
                  value:
                    paymentQualityStats.failedRatePct == null
                      ? "Unavailable"
                      : `${paymentQualityStats.failedRatePct.toFixed(1)}%`,
                  spectrum: "hot",
                  empty: paymentQualityStats.failedRatePct == null,
                  emptyHint: "No payment records for these calls yet.",
                  onClick: () => setSelected({ kind: "payment", metric: "failedPaymentRate" }),
                },
                {
                  key: "failedPaymentCount",
                  label: "Failed Payments",
                  value: fmtN0(paymentQualityStats.failedCount),
                  spectrum: "hot",
                  empty: paymentQualityStats.total === 0,
                  emptyHint: "No payment records for these calls yet.",
                  onClick: () => setSelected({ kind: "payment", metric: "failedPaymentCount" }),
                },
                {
                  key: "recoveredFailedPayments",
                  label: "Recovered Failed Payments (inferred)",
                  value: fmtN0(paymentQualityStats.recoveredFailedCount),
                  spectrum: "mid",
                  empty: paymentQualityStats.failedCount === 0,
                  emptyHint:
                    paymentQualityStats.failedCount === 0
                      ? "No failed payments in this range."
                      : "Inferred from a later successful payment on the same call — not a direct retry record.",
                  onClick: () =>
                    setSelected({ kind: "payment", metric: "recoveredFailedPayments" }),
                },
                {
                  key: "depositToFullPayment",
                  label: "Deposit → Full Payment",
                  value:
                    paymentQualityStats.depositToFullPaymentPct == null
                      ? "Unavailable"
                      : `${paymentQualityStats.depositToFullPaymentPct.toFixed(1)}%`,
                  spectrum: "hot",
                  empty: paymentQualityStats.depositToFullPaymentPct == null,
                  emptyHint: paymentQualityStats.hasReliableCallLinkage
                    ? "Requires a deposit and payment records for these calls."
                    : "Not connected — no payment has ever been linked to a call yet (processor webhooks record payments, but not which call produced them).",
                  onClick: () => setSelected({ kind: "payment", metric: "depositToFullPayment" }),
                },
                {
                  key: "futureScheduledCash",
                  label: "Future Scheduled Cash",
                  value:
                    paymentQualityStats.futureScheduledCents == null
                      ? "Unavailable"
                      : fmtMoney(paymentQualityStats.futureScheduledCents),
                  spectrum: "mid",
                  empty:
                    paymentQualityStats.futureScheduledCents == null ||
                    paymentQualityStats.futureScheduledCents === 0,
                  emptyHint: paymentQualityStats.hasReliableCallLinkage
                    ? "No outstanding payment-plan balance in this range."
                    : "Not connected — no payment has ever been linked to a call yet, so remaining balance can't be calculated. This is NOT the same as $0 collected.",
                  onClick: () => setSelected({ kind: "payment", metric: "futureScheduledCash" }),
                },
                {
                  // Pulled out of the old catch-all "Secondary stats"
                  // section — this is deal-quality/revenue information, so
                  // it lives with the rest of payment quality, not a
                  // generic leftover bucket. Not duplicated anywhere else.
                  key: "downsells",
                  label: "Downsells",
                  value: downsells.toLocaleString(),
                  spectrum: "mid",
                  empty: !downsells,
                  emptyHint: "No downsells logged in this range.",
                },
              ]}
            />

            {sectionHeader("C · No-show recovery")}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <button
                type="button"
                disabled={noShowRecovery.noShowCount === 0}
                onClick={() => setSelected({ kind: "noshow", index: 0 })}
                className="rounded-lg border border-border/70 bg-card p-3 text-left transition hover:border-spectrum-mid/50 hover:bg-muted/20 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border/70 disabled:hover:bg-card"
              >
                <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                  No-shows in range
                </div>
                <div className="mt-1 font-sans tabular-nums text-lg font-semibold">
                  {noShowRecovery.noShowCount}
                </div>
              </button>
              <button
                type="button"
                disabled={noShowRecovery.rebookedCount === 0}
                onClick={() => setSelected({ kind: "noshow", index: 3 })}
                className="rounded-lg border border-border/70 bg-card p-3 text-left transition hover:border-spectrum-mid/50 hover:bg-muted/20 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border/70 disabled:hover:bg-card"
              >
                <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                  No-shows Rebooked
                </div>
                <div className="mt-1 font-sans tabular-nums text-lg font-semibold">
                  {noShowRecovery.rebookedCount}
                </div>
                <div className="mt-1 text-3xs text-muted-foreground">
                  A follow-up call was logged — not yet counted as recovered
                </div>
              </button>
              <button
                type="button"
                disabled={noShowRecovery.noShowCount === 0}
                onClick={() => setSelected({ kind: "noshow", index: 1 })}
                className="rounded-lg border border-border/70 bg-card p-3 text-left transition hover:border-spectrum-mid/50 hover:bg-muted/20 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border/70 disabled:hover:bg-card"
              >
                <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                  Recovered Show Rate
                </div>
                <div className="mt-1 font-sans tabular-nums text-lg font-semibold">
                  {noShowRecovery.recoveredShowRate == null
                    ? "—"
                    : `${noShowRecovery.recoveredShowRate.toFixed(0)}%`}
                </div>
                <div className="mt-1 text-3xs text-muted-foreground">
                  Rescheduled and re-attended after a no-show
                </div>
              </button>
              <button
                type="button"
                disabled={noShowRecovery.recovered.length === 0}
                onClick={() => setSelected({ kind: "noshow", index: 2 })}
                className="rounded-lg border border-border/70 bg-card p-3 text-left transition hover:border-spectrum-mid/50 hover:bg-muted/20 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border/70 disabled:hover:bg-card"
              >
                <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                  Recovered Close Rate
                </div>
                <div className="mt-1 font-sans tabular-nums text-lg font-semibold">
                  {noShowRecovery.recoveredCloseRate == null
                    ? "—"
                    : `${noShowRecovery.recoveredCloseRate.toFixed(0)}%`}
                </div>
              </button>
            </div>

            {sectionHeader("D · Call quality & coaching")}
            <KpiBand
              title="Call quality"
              items={[
                {
                  key: "avgCallDuration",
                  label: "Average Call Duration",
                  value:
                    avgCallDurationSeconds == null
                      ? "Not logged"
                      : `${Math.round(avgCallDurationSeconds / 60)}m`,
                  spectrum: "cold",
                  empty: avgCallDurationSeconds == null,
                  emptyHint: "No call-length data logged in this range.",
                },
                {
                  key: "avgTalkTime",
                  label: "Average Talk Time",
                  value:
                    avgTalkSeconds == null ? "Not logged" : `${Math.round(avgTalkSeconds / 60)}m`,
                  spectrum: "cold",
                  empty: avgTalkSeconds == null,
                  emptyHint: "No talk-time data logged in this range.",
                },
                {
                  key: "talkListenRatio",
                  label: "Talk / Listen Ratio",
                  value:
                    avgTalkListenRatioPct == null
                      ? "Not logged"
                      : `${Math.round(avgTalkListenRatioPct)}% talk`,
                  spectrum: "mid",
                  empty: avgTalkListenRatioPct == null,
                  emptyHint: "Needs both call length and talk time on the same call.",
                },
              ]}
            />
            <KpiBand
              title="Coaching"
              items={[
                {
                  key: "callsReviewed",
                  label: "Calls Reviewed",
                  value: coachingReviewCount.toLocaleString(),
                  spectrum: "hot",
                  empty: coachingReviewCount === 0,
                  emptyHint: "No coaching reviews logged in this range.",
                  // The real reviewed-call records are already rendered
                  // unconditionally in CoachingPanel just below — jump
                  // there instead of opening a second panel that would
                  // just duplicate the same rows.
                  onClick: () =>
                    document
                      .getElementById("coaching-panel")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" }),
                },
              ]}
            />
            <div id="coaching-panel">
              <CoachingPanel orgId={orgId} range={range} />
            </div>

            {sectionHeader("E · Pipeline & team visibility")}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <button
                type="button"
                onClick={() => setSelected({ kind: "pipeline", index: 0 })}
                className="rounded-lg border border-border/70 bg-card p-3 text-left transition hover:border-spectrum-mid/50 hover:bg-muted/20"
              >
                <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                  Deals Expected to Close · {formatRangeLabel(range)}
                </div>
                <div className="mt-1 font-sans tabular-nums text-lg font-semibold">
                  {dealsExpectedToClose.length}
                </div>
              </button>
              <div className="rounded-lg border border-border/70 bg-card p-3">
                <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                  Active Follow-ups
                </div>
                <div className="mt-1 font-sans tabular-nums text-lg font-semibold">
                  {activeFollowUpsCount}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelected({ kind: "pipeline", index: 1 })}
                className="rounded-lg border border-border/70 bg-card p-3 text-left transition hover:border-destructive/50 hover:bg-muted/20"
              >
                <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                  Overdue Follow-ups
                </div>
                <div className="mt-1 font-sans tabular-nums text-lg font-semibold text-destructive">
                  {overdueFollowUps.length}
                </div>
              </button>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">Post-call disposition mix</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    Canonical taxonomy from recorded call status and offer fields
                  </div>
                </div>
                <span className="text-3xs uppercase tracking-wider text-muted-foreground">
                  {list.length} calls
                </span>
              </div>
              {list.length ? (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {dispositionMix.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      disabled={item.count === 0}
                      onClick={() =>
                        setSelected({
                          kind: "disposition",
                          source: "status",
                          value: item.value,
                          label: item.label,
                        })
                      }
                      className="rounded-lg border border-border/70 bg-background/40 p-3 text-left transition hover:border-spectrum-mid/50 hover:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border/70 disabled:hover:bg-background/40"
                    >
                      <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                        {item.label}
                      </div>
                      <div className="mt-1 font-sans tabular-nums text-xl font-semibold">
                        {item.count}
                      </div>
                      <div className="mt-1 text-3xs text-muted-foreground">
                        {pct(item.count, list.length)} of calls
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="mt-4 rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No post-call dispositions in this date range.
                </div>
              )}
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">Closer-logged disposition mix</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    The closer's own reason for the outcome — not inferred from status
                  </div>
                </div>
              </div>
              {manualDispositionMix.length ? (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {manualDispositionMix.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      disabled={item.count === 0}
                      onClick={() =>
                        setSelected({
                          kind: "disposition",
                          source: "manual",
                          value: item.value,
                          label: item.label,
                        })
                      }
                      className={`text-left transition hover:bg-muted/30 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-background/20 rounded-lg border p-3 ${item.value === "not_logged" ? "border-dashed border-border/50 bg-background/20" : "border-border/70 bg-background/40"}`}
                    >
                      <div className="text-3xs uppercase tracking-wider text-muted-foreground">
                        {item.label}
                      </div>
                      <div className="mt-1 font-sans tabular-nums text-xl font-semibold">
                        {item.count}
                      </div>
                      <div className="mt-1 text-3xs text-muted-foreground">
                        {pct(item.count, list.length)} of calls
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="mt-4 rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                  No calls in this date range.
                </div>
              )}
            </div>
            <GlassTableShell
              toolbar={
                <div className="text-2xs uppercase tracking-wider text-muted-foreground font-semibold">
                  Follow-up pipeline · {followUps.length} calls awaiting next touch
                </div>
              }
              maxHeight="420px"
            >
              <table className="w-full text-sm">
                <thead className="sticky-thead bg-muted/40 text-2xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left p-3">Closer</th>
                    <th className="text-left p-3">Lead</th>
                    <th className="text-left p-3">Type</th>
                    <th className="text-left p-3">Follow-up date</th>
                    <th className="text-left p-3">Reason</th>
                    <th className="text-left p-3">Summary</th>
                    <th className="text-right p-3 font-sans tabular-nums">Pitched $</th>
                  </tr>
                </thead>
                <tbody>
                  {followUps.map((c) => {
                    // requested_followup_at when the closer captured one
                    // (Follow-Up Details step) — never scheduled_for (the
                    // original call date) substituted in its place, only
                    // used as a fallback for follow-up records logged
                    // before this field existed.
                    const dueRaw = requestedFollowUpDate(c);
                    const dueDate = dueRaw ? new Date(dueRaw) : null;
                    const daysDiff = dueDate
                      ? Math.floor((dueDate.getTime() - Date.now()) / 86400e3)
                      : null;
                    const typeLabel = followUpTypeLabel(c.eod_lead_status);
                    const reasonLabel = c.followup_reason
                      ? objectionCategoryLabel(c.followup_reason)
                      : null;
                    const reasonTitle =
                      c.followup_reason === OTHER_OBJECTION_VALUE && c.followup_reason_other
                        ? c.followup_reason_other
                        : undefined;
                    const pitchedCents = c.followup_amount_pitched_cents ?? c.contract_value_cents;
                    return (
                      <tr key={c.id} className="border-t border-border/70 hover:bg-muted/20">
                        <td className="p-3 font-medium">{c.closer_name || "—"}</td>
                        <td className="p-3 text-xs">{c.lead_email || c.leads?.full_name || "—"}</td>
                        <td className="p-3 text-xs">
                          {typeLabel ? (
                            <span
                              className={`rounded px-1.5 py-0.5 text-3xs uppercase tracking-wide ${CHIP_TONE_CLASSES.default}`}
                            >
                              {typeLabel}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="p-3 text-xs">
                          {dueDate ? dueDate.toLocaleDateString() : "—"}
                          {daysDiff !== null && (
                            <span
                              className={`ml-2 rounded px-1.5 py-0.5 text-3xs ${
                                daysDiff < 0
                                  ? CHIP_TONE_CLASSES.destructive
                                  : daysDiff === 0
                                    ? CHIP_TONE_CLASSES.warning
                                    : CHIP_TONE_CLASSES.default
                              }`}
                            >
                              {daysDiff < 0
                                ? `${Math.abs(daysDiff)}d overdue`
                                : daysDiff === 0
                                  ? "Due today"
                                  : `in ${daysDiff}d`}
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-xs" title={reasonTitle}>
                          {reasonLabel ?? "—"}
                        </td>
                        <td className="p-3 text-xs text-muted-foreground max-w-[280px] truncate">
                          {c.call_summary || "—"}
                          {c.followup_notes && (
                            <span className="block truncate text-3xs italic">
                              {c.followup_notes}
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-right font-sans tabular-nums">
                          {pitchedCents ? "$" + (pitchedCents / 100).toLocaleString() : "—"}
                        </td>
                      </tr>
                    );
                  })}
                  {followUps.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <EmptyState
                          icon={<Clock3 className="h-4 w-4" />}
                          title="No follow-ups pending"
                          description='Tag calls as "Follow Up" to surface them here.'
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </GlassTableShell>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <RepLeaderboard
                titlePrefix="Closer leaderboard"
                metrics={closerMetrics}
                metricKey={lbMetric}
                onMetricChange={setLbMetric}
                people={lbPeople}
                emptyLabel={
                  demoMode
                    ? "Demo data not connected for this leaderboard."
                    : "No closers in range."
                }
                dateRange={lbRange}
                onDateRangeChange={setLbOverride}
                overridden={!!lbOverride}
                onResetRange={() => setLbOverride(null)}
              />
              <div className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider mb-3">
                  <ActivityIcon className="h-3.5 w-3.5 text-accent" /> Rep activity heatmap · calls
                  by weekday
                </div>
                <HeatmapGrid
                  rowLabels={activityHeatmap.rows}
                  colLabels={activityHeatmap.cols}
                  data={activityHeatmap.data}
                  valueFmt={(v) => `${v} calls`}
                  variant="spectrum"
                />
              </div>
            </div>
            <GlassTableShell
              toolbar={
                <div className="text-2xs uppercase tracking-wider text-muted-foreground font-semibold">
                  Closer scorecard
                </div>
              }
              maxHeight="420px"
            >
              <table className="w-full text-sm">
                <thead className="sticky-thead bg-muted/40 text-2xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left p-3">Closer</th>
                    <th className="text-right p-3 font-sans tabular-nums">Booked</th>
                    <th className="text-right p-3 font-sans tabular-nums">Showed</th>
                    <th className="text-right p-3 font-sans tabular-nums">Closes</th>
                    <th className="text-right p-3 font-sans tabular-nums">Show %</th>
                    <th className="text-right p-3 font-sans tabular-nums">Close %</th>
                    <th className="text-right p-3 font-sans tabular-nums">Offer→Close</th>
                    <th className="text-right p-3 font-sans tabular-nums">Avg deal</th>
                    <th className="text-right p-3 font-sans tabular-nums">Cash</th>
                  </tr>
                </thead>
                <tbody>
                  {scorecard.map((s) => (
                    <tr key={s.name} className="border-t border-border/70 hover:bg-muted/20">
                      <td className="p-3 font-medium">{s.name}</td>
                      <td className="p-3 text-right font-sans tabular-nums">{s.booked}</td>
                      <td className="p-3 text-right font-sans tabular-nums">{s.showed}</td>
                      <td className="p-3 text-right font-sans tabular-nums">{s.closes}</td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {s.showRate === null ? "—" : `${s.showRate.toFixed(1)}%`}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {s.closeRate === null ? "—" : `${s.closeRate.toFixed(1)}%`}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {s.offerToClose === null ? "—" : `${s.offerToClose.toFixed(1)}%`}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {s.avgDeal ? fmtMoney(s.avgDeal) : "—"}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums text-[color:var(--color-success)]">
                        {fmtMoney(s.cash)}
                      </td>
                    </tr>
                  ))}
                  {scorecard.length === 0 && (
                    <tr>
                      <td colSpan={9}>
                        <EmptyState
                          icon={<Trophy className="h-4 w-4" />}
                          title="No closers in range"
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </GlassTableShell>

            {sectionHeader("F · Attribution")}
            <GlassTableShell
              toolbar={
                <div className="text-2xs uppercase tracking-wider text-muted-foreground font-semibold">
                  Revenue Source Mix
                </div>
              }
            >
              <table className="w-full text-sm">
                <thead className="sticky-thead bg-muted/40 text-2xs uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left p-3">Source</th>
                    <th className="text-right p-3 font-sans tabular-nums">Shows</th>
                    <th className="text-right p-3 font-sans tabular-nums">Qualified Opps</th>
                    <th className="text-right p-3 font-sans tabular-nums">Offers</th>
                    <th className="text-right p-3 font-sans tabular-nums">Closes</th>
                    <th className="text-right p-3 font-sans tabular-nums">Close Rate</th>
                    <th className="text-right p-3 font-sans tabular-nums">Contracted Revenue</th>
                    <th className="text-right p-3 font-sans tabular-nums">Cash Collected</th>
                    <th className="text-right p-3 font-sans tabular-nums">Collection Rate</th>
                    <th className="text-right p-3 font-sans tabular-nums">Refund/Default Rate</th>
                  </tr>
                </thead>
                <tbody>
                  {revenueSourceMix.map((s) => (
                    <tr key={s.label} className="border-t border-border/70 hover:bg-muted/20">
                      <td className="p-3 font-medium">{s.label}</td>
                      <td className="p-3 text-right font-sans tabular-nums">{s.shows}</td>
                      <td className="p-3 text-right font-sans tabular-nums">{s.qualified}</td>
                      <td className="p-3 text-right font-sans tabular-nums">{s.offers}</td>
                      <td className="p-3 text-right font-sans tabular-nums">{s.closes}</td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {s.closeRatePct == null ? "—" : `${s.closeRatePct.toFixed(1)}%`}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {fmtMoney(s.contractedCents)}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums text-[color:var(--color-success)]">
                        {fmtMoney(s.cashCollectedCents)}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {s.collectionRatePct == null ? "—" : `${s.collectionRatePct.toFixed(1)}%`}
                      </td>
                      <td className="p-3 text-right font-sans tabular-nums">
                        {s.refundDefaultRatePct == null
                          ? "—"
                          : `${s.refundDefaultRatePct.toFixed(1)}%`}
                      </td>
                    </tr>
                  ))}
                  {revenueSourceMix.length === 0 && (
                    <tr>
                      <td colSpan={10}>
                        <EmptyState
                          icon={<Trophy className="h-4 w-4" />}
                          title="No attributed sources in range"
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </GlassTableShell>
            <div className="mt-2">
              <Link
                to="/attribution"
                search={{
                  ...(platformFilter !== "all" ? { platform: platformFilter } : {}),
                  ...(member !== ALL_MEMBERS ? { closerId: member } : {}),
                }}
                className="text-xs text-primary hover:underline"
              >
                View Full Attribution →
              </Link>
            </div>

            {panel && (
              <MetricDetailPanel
                open={!!selected}
                onOpenChange={(v) => !v && setSelected(null)}
                title={panel.title}
                subtitle={`${range.from} → ${range.to}`}
                columns={panel.columns}
                rows={panel.rows}
                rowKey={(c) => c.id}
                cap={panel.cap}
                working={panel.working}
                emptyRowsLabel="No calls in this date range."
              />
            )}
          </>
        );
      })()}
    </>
  );
}
