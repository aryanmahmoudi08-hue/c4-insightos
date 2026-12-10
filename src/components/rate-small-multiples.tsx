import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip } from "recharts";
import { ChartTooltip } from "@/components/chart-tooltip";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { KpiCard } from "@/components/kpi-card";
import { SPECTRUM_VAR, type SpectrumPosition } from "@/lib/spectrum";

export interface RateChartSpec {
  key: string;
  label: string;
  /** Real per-day ratio points (src/lib/trend.ts `seriesRatePoints`) — dated, never a bare sparkline. */
  points: { d: string; pct: number }[];
  /**
   * The rate itself, or `null` when its denominator is zero. A rate over no
   * sample is undefined, not 0% — rendering it as "0.0%" claims a measurement
   * ("nobody picked up") where none was taken ("nothing was dialed"). Callers
   * pass null and the tile shows an em-dash plus `unavailableHint`, matching
   * how every other card on these pages reports absent data.
   */
  currentPct: number | null;
  hint?: string;
  /** Why the rate is unavailable, in the denominator's own terms. */
  unavailableHint?: string;
  deltaPct?: number;
  spectrum: SpectrumPosition;
  onClick?: () => void;
}

/**
 * Operating-rate tiles use the canonical Content Dashboard card shell. The
 * existing dated line chart, delta, hint, no-data state, and click behavior
 * remain intact as card content.
 */
export function RateSmallMultiples({ charts }: { charts: RateChartSpec[] }) {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {charts.map((c) => {
        const unavailable = c.currentPct === null;
        // No rate means no comparison either — a delta against an undefined
        // base would reintroduce exactly the false precision this avoids.
        const hasDelta = !unavailable && c.deltaPct !== undefined && Number.isFinite(c.deltaPct);
        const up = hasDelta && c.deltaPct! > 0.5;
        const down = hasDelta && c.deltaPct! < -0.5;
        const DeltaIcon = up ? TrendingUp : down ? TrendingDown : Minus;
        const color = SPECTRUM_VAR[c.spectrum];
        const noData = unavailable || c.points.length === 0;
        const trend = hasDelta ? (
          <span
            className={
              up
                ? "text-[color:var(--color-success)]"
                : down
                  ? "text-destructive"
                  : "text-muted-foreground"
            }
          >
            <DeltaIcon className="mr-1 inline h-3 w-3" />
            {Math.abs(c.deltaPct!).toFixed(0)}%
          </span>
        ) : undefined;
        const chart = noData ? (
          <div className="flex h-16 items-center justify-center text-xs text-muted-foreground">
            No data in range
          </div>
        ) : (
          <div className="h-16">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={c.points} margin={{ top: 2, right: 2, left: 2, bottom: 0 }}>
                <XAxis
                  dataKey="d"
                  fontSize={8}
                  tickLine={false}
                  axisLine={false}
                  stroke="var(--muted-foreground)"
                  minTickGap={20}
                  tick={{ fontSize: 8 }}
                />
                <YAxis domain={[0, 100]} hide />
                <Tooltip
                  cursor={{ stroke: "var(--border)" }}
                  content={
                    <ChartTooltip
                      formatter={(v: number) => [`${Number(v).toFixed(1)}%`, c.label]}
                    />
                  }
                />
                <Line
                  type="monotone"
                  dataKey="pct"
                  stroke={color}
                  strokeWidth={1.5}
                  dot={false}
                  activeDot={{ r: 3 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        );
        return (
          <KpiCard
            key={c.key}
            label={c.label}
            value={unavailable ? "—" : `${c.currentPct!.toFixed(1)}%`}
            supporting={unavailable ? (c.unavailableHint ?? c.hint) : c.hint}
            trend={trend}
            chart={chart}
            spectrum={c.spectrum}
            onClick={c.onClick}
          />
        );
      })}
    </div>
  );
}
