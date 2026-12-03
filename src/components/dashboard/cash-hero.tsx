import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import {
  ResponsiveContainer,
  Area,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { useCountUp } from "@/hooks/use-count-up";
import { useMoney } from "@/hooks/use-money";
import { type MoneyPoint } from "@/components/money-instrument";
import { type PaceStats } from "./dashboard-shared";
import { MoneyHeroTooltip } from "./money-hero-tooltip";

export function CashHero({
  curr,
  prev,
  revenue,
  series,
  pace,
  prevCashRatePct,
}: {
  curr?: number;
  prev?: number;
  revenue?: number;
  series: MoneyPoint[];
  pace?: PaceStats;
  prevCashRatePct?: number;
}) {
  const animated = useCountUp(curr ?? 0, 700);
  const money = useMoney();
  const hasDelta = curr !== undefined && prev !== undefined;
  // A percentage change needs a positive baseline. With prev === 0 there is
  // none: 0 -> 0 is not "0% change" (nothing was measured to be unchanged),
  // and 0 -> N is not "+100%" (that reads as a doubling rather than a start
  // from nothing). Both cases are null and render as an em-dash, consistent
  // with how the rates on this page now report a missing denominator.
  const delta = hasDelta && prev! > 0 ? ((curr! - prev!) / prev!) * 100 : null;
  const up = delta !== null && delta > 0.5;
  const down = delta !== null && delta < -0.5;
  const DeltaIcon = up ? TrendingUp : down ? TrendingDown : Minus;
  // Null when no revenue was generated — a cash-collected rate is cash over
  // revenue, and "0.0%" against zero revenue asserts that none of the money
  // owed came in, when in fact none was owed.
  const cashRate = revenue && revenue > 0 ? ((curr ?? 0) / revenue) * 100 : null;
  const cashRateDeltaPts =
    cashRate !== null && prevCashRatePct !== undefined ? cashRate - prevCashRatePct : undefined;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <div className="text-sm font-semibold">Cash collected vs. revenue generated</div>
        {hasDelta && (
          <span
            className="delta-pill"
            style={
              {
                "--pill-color": up
                  ? "var(--color-success)"
                  : down
                    ? "var(--destructive)"
                    : "var(--muted-foreground)",
              } as CSSProperties
            }
          >
            <DeltaIcon className="h-3 w-3" />
            {delta === null ? "—" : `${Math.abs(delta).toFixed(0)}%`}
          </span>
        )}
      </div>

      {/* The two figures double as the chart's legend. */}
      <div className="mt-3 grid grid-cols-2 gap-4 px-5 sm:max-w-md">
        <div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="h-2 w-2 rounded-sm bg-[color:var(--spectrum-hot-vivid)]" />
            Cash collected
          </div>
          <div className="mt-1 text-[1.75rem] font-semibold leading-none tabular-nums tracking-[-0.02em] sm:text-3xl">
            {money(animated)}
          </div>
        </div>
        <div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="h-0 w-3 border-t-2 border-dashed border-[color:var(--series-contrast)]" />
            Revenue generated
          </div>
          <div className="mt-1 text-[1.75rem] font-semibold leading-none tabular-nums tracking-[-0.02em] sm:text-3xl">
            {money(revenue ?? 0)}
          </div>
        </div>
      </div>

      <div className="mt-4 min-h-[120px] flex-1 px-2">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={series} margin={{ top: 4, right: 12, left: 12, bottom: 0 }}>
            <defs>
              <linearGradient id="cashHeroGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--spectrum-hot-vivid)" stopOpacity={0.28} />
                <stop offset="100%" stopColor="var(--spectrum-hot-vivid)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis dataKey="d" hide />
            <YAxis hide domain={[0, "auto"]} />
            <Tooltip
              cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
              content={<MoneyHeroTooltip />}
            />
            <Area
              type="monotone"
              dataKey="cash"
              name="cash"
              stroke="var(--spectrum-hot-vivid)"
              fill="url(#cashHeroGrad)"
              strokeWidth={2}
              dot={false}
              isAnimationActive={false}
            />
            <Line
              type="monotone"
              dataKey="revenue"
              name="revenue"
              stroke="var(--series-contrast)"
              strokeDasharray="5 4"
              strokeWidth={1.5}
              dot={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <dl className="grid grid-cols-3 divide-x divide-border border-t border-border text-xs">
        <div className="px-3 py-3 sm:px-5">
          <dt className="text-muted-foreground">Prior period</dt>
          <dd className="mt-0.5 font-semibold tabular-nums">
            {prev !== undefined ? money(prev) : "—"}
          </dd>
        </div>
        <div className="px-3 py-3 sm:px-5">
          <dt className="text-muted-foreground">Cash collected rate</dt>
          <dd className="mt-0.5 font-semibold tabular-nums">
            {cashRate === null ? "—" : `${cashRate.toFixed(1)}%`}
            {cashRateDeltaPts !== undefined && (
              <span
                className={cn(
                  "ml-1.5 font-normal",
                  cashRateDeltaPts >= 0 ? "text-[color:var(--color-success)]" : "text-destructive",
                )}
              >
                {cashRateDeltaPts >= 0 ? "+" : ""}
                {cashRateDeltaPts.toFixed(1)}pt
              </span>
            )}
          </dd>
        </div>
        <div className="px-3 py-3 sm:px-5">
          <dt className="text-muted-foreground">Daily pace</dt>
          <dd className="mt-0.5 font-semibold tabular-nums">
            {pace ? money(pace.dailyPace) : "—"}
          </dd>
        </div>
      </dl>
    </div>
  );
}
