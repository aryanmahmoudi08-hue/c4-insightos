import { useMoney } from "@/hooks/use-money";
import { FollowCursorTooltip } from "@/components/chart-tooltip";
import { type MoneyPoint } from "@/components/money-instrument";

/** Cash Collected mega-hero (Part B1/B4) — the dashboard's one hero moment. Mega
 * number (serif, spectrum-hot per B4's "converted/cash" position) count-up's on
 * date-range change; the daily-cash series renders as a dim ambient background
 * area chart, not a readable standalone chart (the full readable version stays
 * in the Charts row below, untouched — nothing here replaces it). */
export function MoneyHeroTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ payload: MoneyPoint }>;
  label?: string;
}) {
  const money = useMoney();
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  if (!point) return null;
  const rate = point.revenue > 0 ? (point.cash / point.revenue) * 100 : null;
  const date = new Date(`${point.d}T00:00:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return (
    <FollowCursorTooltip active={active}>
      <div className="rounded-lg border border-border bg-popover/95 px-3 py-2 text-xs shadow-xl">
        <div className="mb-1.5 text-2xs font-medium text-muted-foreground">{date || label}</div>
        <div className="space-y-0.5 font-sans tabular-nums">
          <div className="flex items-center justify-between gap-5">
            <span className="text-spectrum-hot">Cash Collected</span>
            <span className="text-spectrum-hot">{money(point.cash)}</span>
          </div>
          <div className="flex items-center justify-between gap-5">
            <span className="text-foreground">Revenue Generated</span>
            <span className="text-foreground">{money(point.revenue)}</span>
          </div>
          <div className="mt-1 border-t border-border/60 pt-1 text-muted-foreground">
            Cash collected rate:{" "}
            <span className="text-foreground">{rate === null ? "—" : `${rate.toFixed(1)}%`}</span>
          </div>
        </div>
      </div>
    </FollowCursorTooltip>
  );
}
