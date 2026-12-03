import { CheckCircle2, Lightbulb } from "lucide-react";
import { type FunnelStage as DerivedFunnelStage } from "@/lib/funnel-derivation";
import { type TargetProgress } from "@/lib/kpi-targets";

/**
 * "What requires attention?" — a small, honest list of real, deterministic
 * findings (never a recreation of the removed Action & Intelligence section,
 * never an AI call). Each insight is derived from numbers already computed
 * on this page; "All clear" when nothing meets the bar rather than padding
 * the list to hit a count.
 */
export function ExecutiveInsights({
  leakIndex,
  funnelStages,
  targetProgress,
  fmtMoney,
}: {
  leakIndex: number | null;
  funnelStages: DerivedFunnelStage[];
  targetProgress?: TargetProgress | null;
  fmtMoney: (cents: number) => string;
}) {
  type Insight = {
    key: string;
    claim: string;
    metric: string;
    implication?: string;
    action: string;
  };
  const insights: Insight[] = [];

  // The "largest funnel leak" finding itself lives ONLY in the Largest
  // Funnel Leak card directly under the Funnel Diagnostic above (same
  // leakCap/leakAction derivation) — it used to also duplicate here as its
  // own "Requires attention" insight. leakIndex/funnelStages are still used
  // below by the pace insight's own recommended-action text, so those stay
  // as props even though this list no longer generates a leak entry.

  if (
    targetProgress &&
    (targetProgress.status === "behind" || targetProgress.status === "at_risk")
  ) {
    insights.push({
      key: "pace",
      claim:
        targetProgress.status === "at_risk"
          ? "At risk of missing this month's cash target"
          : "Behind pace on this month's cash target",
      metric: targetProgress.reason,
      implication:
        targetProgress.variance != null
          ? `Currently ${fmtMoney(Math.abs(targetProgress.variance))} ${
              targetProgress.variance < 0 ? "short of" : "ahead of"
            } where this month should be.`
          : undefined,
      action:
        leakIndex != null && funnelStages[leakIndex]
          ? `Focus on ${funnelStages[leakIndex - 1]?.label} → ${funnelStages[leakIndex]?.label} (see Funnel Diagnostic above) to close the gap.`
          : "Increase booked-call volume or prioritize higher-intent leads to close the gap.",
    });
  }

  if (insights.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-card p-4 text-sm text-foreground">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-[color:var(--color-success)]" />
        All clear — continue monitoring cash pace and funnel conversion.
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {insights.slice(0, 5).map((insight) => (
        <div key={insight.key} className="rounded-lg border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-3xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <Lightbulb className="h-3.5 w-3.5 text-spectrum-mid" /> Requires attention
          </div>
          <div className="mt-1.5 text-sm font-semibold text-foreground">{insight.claim}</div>
          <p className="mt-1 text-xs text-muted-foreground">{insight.metric}</p>
          {insight.implication && (
            <p className="mt-1 text-xs text-muted-foreground">{insight.implication}</p>
          )}
          <p className="mt-2 text-xs">
            <span className="font-semibold text-foreground">Recommended: </span>
            <span className="text-muted-foreground">{insight.action}</span>
          </p>
        </div>
      ))}
    </div>
  );
}
