import { useMoney } from "@/hooks/use-money";
import { FollowCursorTooltip } from "@/components/chart-tooltip";
import { dayKeyLabel, type RunningMoneyPoint } from "@/lib/money-running-totals";

/** Tooltip for the cash hero's running-total chart: the totals up to the
 * hovered day, what that day added, and the cash collected rate so far. */
export function MoneyHeroTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ payload: RunningMoneyPoint }>;
  label?: string;
}) {
  const money = useMoney();
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  if (!point) return null;
  const rate = point.revenueToDate > 0 ? (point.cashToDate / point.revenueToDate) * 100 : null;
  const date = dayKeyLabel(point.d);
  return (
    <FollowCursorTooltip active={active}>
      <div className="min-w-[13rem] rounded-lg border border-border bg-popover/95 px-3 py-2.5 text-xs shadow-xl backdrop-blur">
        <div className="mb-2 text-2xs font-medium text-muted-foreground">{date || label}</div>
        <div className="grid grid-cols-[1fr_auto_auto] items-baseline gap-x-4 gap-y-1 tabular-nums">
          <span className="text-3xs text-muted-foreground">To date</span>
          <span className="text-right text-3xs text-muted-foreground">Total</span>
          <span className="text-right text-3xs text-muted-foreground">That day</span>

          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-[color:var(--cash-series)]" />
            Cash collected
          </span>
          <span className="text-right font-semibold">{money(point.cashToDate)}</span>
          <span className="text-right text-muted-foreground">+{money(point.cash)}</span>

          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-sm bg-[color:var(--revenue-series)]" />
            Revenue generated
          </span>
          <span className="text-right font-semibold">{money(point.revenueToDate)}</span>
          <span className="text-right text-muted-foreground">+{money(point.revenue)}</span>
        </div>
        <div className="mt-2 border-t border-border/60 pt-1.5 text-muted-foreground">
          Cash collected rate so far:{" "}
          <span className="font-medium text-foreground">
            {rate === null ? "—" : `${rate.toFixed(1)}%`}
          </span>
        </div>
      </div>
    </FollowCursorTooltip>
  );
}
