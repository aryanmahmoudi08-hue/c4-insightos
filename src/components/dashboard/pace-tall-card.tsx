import { cn } from "@/lib/utils";
import { useMoney } from "@/hooks/use-money";
import { STATUS_LABELS, type TargetProgress } from "@/lib/kpi-targets";
import { TARGET_STATUS_TONE, type PaceStats } from "./dashboard-shared";

export function PaceTallCard({
  pace,
  targetProgress,
}: {
  pace?: PaceStats;
  targetProgress?: TargetProgress | null;
}) {
  const money = useMoney();
  if (!pace) return null;
  const progress = Math.min(100, (pace.dayOfMonth / pace.daysInMonth) * 100);
  const remaining = Math.max(0, pace.daysInMonth - pace.dayOfMonth);
  const hasTarget = targetProgress && targetProgress.status !== "no_target";
  return (
    <div className="flex h-full flex-col rounded-xl border border-border bg-card">
      <div className="px-5 pt-4 text-sm font-semibold">Month-end pace</div>

      <div className="px-5 pt-3">
        <div className="text-xs text-muted-foreground">Projected close</div>
        <div className="mt-1 text-3xl font-semibold leading-none tabular-nums tracking-[-0.02em]">
          {money(pace.projection)}
        </div>
      </div>

      <div className="px-5 pt-4">
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>
            Day {pace.dayOfMonth} of {pace.daysInMonth}
          </span>
          <span className="tabular-nums">{remaining} days left</span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-accent" style={{ width: `${progress}%` }} />
        </div>
      </div>

      <dl className="mt-4 divide-y divide-border border-y border-border text-sm">
        <div className="flex items-center justify-between px-5 py-2.5">
          <dt className="text-muted-foreground">Collected so far</dt>
          <dd className="font-semibold tabular-nums">{money(pace.monthCash)}</dd>
        </div>
        <div className="flex items-center justify-between px-5 py-2.5">
          <dt className="text-muted-foreground">Per day</dt>
          <dd className="font-semibold tabular-nums">{money(pace.dailyPace)}</dd>
        </div>
        {hasTarget && targetProgress && (
          <>
            <div className="flex items-center justify-between px-5 py-2.5">
              <dt className="text-muted-foreground">Target · {targetProgress.periodLabel}</dt>
              <dd className="font-semibold tabular-nums">
                {money(targetProgress.targetValue ?? 0)}
              </dd>
            </div>
            <div className="flex items-center justify-between px-5 py-2.5">
              <dt className={cn("font-medium", TARGET_STATUS_TONE[targetProgress.status])}>
                {STATUS_LABELS[targetProgress.status]}
              </dt>
              <dd
                className={cn(
                  "tabular-nums",
                  (targetProgress.variance ?? 0) >= 0
                    ? "text-[color:var(--color-success)]"
                    : "text-destructive",
                )}
              >
                {(targetProgress.variance ?? 0) >= 0 ? "+" : "−"}
                {money(Math.abs(targetProgress.variance ?? 0))}
              </dd>
            </div>
          </>
        )}
      </dl>

      <div className="mt-auto space-y-1 px-5 py-3 text-xs text-muted-foreground">
        {hasTarget && targetProgress ? (
          targetProgress.requiredDailyPace != null &&
          targetProgress.daysRemaining > 0 && (
            <p>Needs {money(targetProgress.requiredDailyPace)}/day to reach target.</p>
          )
        ) : (
          <p>No monthly cash target set. Add one in Team → KPI Targets to track pace against it.</p>
        )}
        {pace.fxIncomplete && (
          <p className="text-[color:var(--color-warning)]">
            Some non-USD payments are left out (exchange rate missing).
          </p>
        )}
      </div>
    </div>
  );
}
