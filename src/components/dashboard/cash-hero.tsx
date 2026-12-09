import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { type CSSProperties, useMemo } from "react";
import { cn } from "@/lib/utils";
import {
  ResponsiveContainer,
  Area,
  ComposedChart,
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
import {
  dayKeyLabel,
  runningMoneyTotals,
  type RunningMoneyPoint,
} from "@/lib/money-running-totals";

/** Dot on the last point only: where each total lands today. */
function EndDot({
  cx,
  cy,
  index,
  last,
  color,
}: {
  cx?: number;
  cy?: number;
  index?: number;
  last: number;
  color: string;
}) {
  if (index !== last || cx === undefined || cy === undefined) return null;
  return (
    <g>
      <circle cx={cx} cy={cy} r={7} fill={color} opacity={0.18} />
      <circle cx={cx} cy={cy} r={3.5} fill={color} stroke="var(--card)" strokeWidth={1.5} />
    </g>
  );
}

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
  const running: RunningMoneyPoint[] = useMemo(() => runningMoneyTotals(series), [series]);
  const lastIndex = running.length - 1;
  // Three date marks: start, middle, end — enough to read the period.
  const ticks =
    running.length > 2
      ? [running[0].d, running[Math.floor(lastIndex / 2)].d, running[lastIndex].d]
      : running.map((p) => p.d);
  const cashRateDeltaPts =
    cashRate !== null && prevCashRatePct !== undefined ? cashRate - prevCashRatePct : undefined;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <div>
          <div className="text-sm font-semibold">Cash collected vs. revenue generated</div>
          <div className="text-2xs text-muted-foreground">Running total for the period</div>
        </div>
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
            <span className="h-2 w-2 rounded-sm bg-[color:var(--cash-series)]" />
            Cash collected
          </div>
          <div className="mt-1 text-[1.75rem] font-semibold leading-none tabular-nums tracking-[-0.02em] sm:text-3xl">
            {money(animated)}
          </div>
        </div>
        <div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="h-2 w-2 rounded-sm bg-[color:var(--revenue-series)]" />
            Revenue generated
          </div>
          <div className="mt-1 text-[1.75rem] font-semibold leading-none tabular-nums tracking-[-0.02em] sm:text-3xl">
            {money(revenue ?? 0)}
          </div>
        </div>
      </div>

      <div className="mt-3 min-h-[130px] flex-1 px-1">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={running} margin={{ top: 10, right: 18, left: 18, bottom: 0 }}>
            <defs>
              <linearGradient id="cashHeroCash" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--cash-series)" stopOpacity={0.42} />
                <stop offset="100%" stopColor="var(--cash-series)" stopOpacity={0.03} />
              </linearGradient>
              <linearGradient id="cashHeroRevenue" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--revenue-series)" stopOpacity={0.16} />
                <stop offset="100%" stopColor="var(--revenue-series)" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" vertical={false} />
            <XAxis
              dataKey="d"
              ticks={ticks}
              tickFormatter={dayKeyLabel}
              interval={0}
              axisLine={false}
              tickLine={false}
              tickMargin={6}
              height={20}
              tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
            />
            <YAxis hide domain={[0, "auto"]} />
            <Tooltip
              cursor={{
                stroke: "var(--muted-foreground)",
                strokeDasharray: "3 3",
                strokeOpacity: 0.6,
              }}
              content={<MoneyHeroTooltip />}
            />
            <Area
              type="monotoneX"
              dataKey="revenueToDate"
              name="revenue"
              stroke="var(--revenue-series)"
              strokeWidth={1.75}
              fill="url(#cashHeroRevenue)"
              dot={<EndDot last={lastIndex} color="var(--revenue-series)" />}
              activeDot={{
                r: 4,
                fill: "var(--revenue-series)",
                stroke: "var(--card)",
                strokeWidth: 2,
              }}
              isAnimationActive={false}
            />
            <Area
              type="monotoneX"
              dataKey="cashToDate"
              name="cash"
              stroke="var(--cash-series)"
              strokeWidth={2.5}
              fill="url(#cashHeroCash)"
              dot={<EndDot last={lastIndex} color="var(--cash-series)" />}
              activeDot={{
                r: 4,
                fill: "var(--cash-series)",
                stroke: "var(--card)",
                strokeWidth: 2,
              }}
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
