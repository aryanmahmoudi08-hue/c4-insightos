import { motion } from "motion/react";
import { Trophy } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { SPRING } from "@/lib/motion-tokens";
import {
  PERIOD_GRAINS,
  PERIOD_METRICS,
  localDate,
  rankPeriods,
  type PeriodMetricKey,
} from "@/lib/period-leaderboard";
import type { useDashboard } from "./use-dashboard";

const fmtCount = (n: number) => new Intl.NumberFormat("en-US").format(Math.round(n));

/**
 * Main Hub "Best periods": the workspace's top 5 months, weeks or days by
 * one metric, biggest first, plus where the current period stands.
 */
export function PeriodLeaderboard({ dash }: { dash: ReturnType<typeof useDashboard> }) {
  const {
    periodBoard,
    periodBoardError,
    periodGrain,
    setPeriodGrain,
    periodMetric,
    setPeriodMetric,
    timezone,
    money,
  } = dash;
  const metric = PERIOD_METRICS.find((m) => m.key === periodMetric) ?? PERIOD_METRICS[0];
  const grain = PERIOD_GRAINS.find((g) => g.key === periodGrain) ?? PERIOD_GRAINS[0];
  const today = localDate(new Date().toISOString(), timezone);
  const ranking = periodBoard
    ? rankPeriods(periodBoard.grains[periodGrain], periodMetric, periodGrain, today)
    : null;
  const top = ranking?.top ?? [];
  const max = Math.max(1, ...top.map((p) => p.value));
  const show = (v: number) => (metric.money ? money(v) : fmtCount(v));
  const nowWord = { month: "This month", week: "This week", day: "Today" }[periodGrain];

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Trophy className="h-4 w-4 text-accent" />
          Best {grain.plural}
          <span className="font-normal text-muted-foreground"> · by {metric.label}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Rank by"
            className="inline-flex rounded-lg border border-border p-0.5"
          >
            {PERIOD_GRAINS.map((g) => {
              const on = g.key === periodGrain;
              return (
                <button
                  key={g.key}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPeriodGrain(g.key)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs transition-colors",
                    on
                      ? "bg-secondary font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {g.label}
                </button>
              );
            })}
          </div>
          <Select value={periodMetric} onValueChange={(v) => setPeriodMetric(v as PeriodMetricKey)}>
            <SelectTrigger className="h-8 w-[176px] text-xs" aria-label="Metric">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIOD_METRICS.map((m) => (
                <SelectItem key={m.key} value={m.key}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <p className="border-b border-border px-4 py-2 text-2xs leading-relaxed text-muted-foreground">
        <span className="font-semibold text-foreground">#1</span> is the {grain.label.toLowerCase()}{" "}
        with the most {metric.label.toLowerCase()}. {metric.explains}
      </p>

      {periodBoardError ? (
        <div className="px-4 py-8 text-center text-xs text-muted-foreground">
          Couldn't load your history. Refresh to try again.
        </div>
      ) : !periodBoard ? (
        <ol className="space-y-1 p-2" aria-busy>
          {[0, 1, 2, 3, 4].map((i) => (
            <li key={i} className="h-10 animate-pulse rounded-md bg-muted/40" />
          ))}
        </ol>
      ) : top.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-muted-foreground">
          No {metric.label.toLowerCase()} recorded yet, so there's nothing to rank.
        </div>
      ) : (
        <ol className="space-y-1 p-2">
          {top.map((p) => {
            const share = Math.min(100, (p.value / max) * 100);
            const isNow = ranking?.current?.key === p.key;
            return (
              <motion.li
                key={p.key}
                layout
                transition={SPRING.gentle}
                className="relative flex items-center gap-3 overflow-hidden rounded-md px-3 py-2"
              >
                <motion.span
                  aria-hidden
                  className="absolute inset-y-0 left-0 rounded-md"
                  style={{
                    background: `color-mix(in oklch, var(--accent) ${p.rank === 1 ? 28 : 14}%, transparent)`,
                  }}
                  initial={false}
                  animate={{ width: `${share}%` }}
                  transition={SPRING.gentle}
                />
                <span
                  className={cn(
                    "relative w-6 shrink-0 text-center font-mono text-xs tabular-nums",
                    p.rank === 1 ? "font-bold text-accent" : "text-muted-foreground",
                  )}
                >
                  #{p.rank}
                </span>
                <span className="relative min-w-0 flex-1 truncate text-sm font-medium">
                  {p.label}
                </span>
                {isNow && (
                  <span className="relative shrink-0 rounded border border-accent/40 px-1.5 py-px text-4xs uppercase tracking-wider text-accent">
                    In progress
                  </span>
                )}
                <span className="relative shrink-0 text-sm font-semibold tabular-nums">
                  {show(p.value)}
                </span>
              </motion.li>
            );
          })}
        </ol>
      )}

      {ranking && ranking.counted > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-2xs text-muted-foreground">
          <span>
            {ranking.current ? (
              <>
                {nowWord} so far:{" "}
                <span className="font-semibold text-foreground">
                  #{ranking.current.rank} of {ranking.current.of}
                </span>{" "}
                · {show(ranking.current.value)}
              </>
            ) : (
              <>
                {nowWord}: no {metric.label.toLowerCase()} yet
              </>
            )}
          </span>
          {periodBoard?.fxIncomplete && metric.money && (
            <span className="text-amber-400/90">Some non-USD amounts left out (no rate)</span>
          )}
        </div>
      )}
    </div>
  );
}
