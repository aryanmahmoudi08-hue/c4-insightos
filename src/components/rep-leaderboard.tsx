import { motion } from "motion/react";
import { X } from "lucide-react";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { avatarFor, useOrgAvatars } from "@/hooks/use-org-avatars";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DateRangePicker, type DateRange } from "@/components/date-range-picker";
import { SPRING } from "@/lib/motion-tokens";
import { SPECTRUM_VAR, type SpectrumPosition } from "@/lib/spectrum";

export interface RepMetricOption<P> {
  key: string;
  label: string;
  /** Funnel position (B4) — drives the value color and progress-bar fill for this metric. */
  spectrum: SpectrumPosition;
  primary: (p: P) => string;
  secondary: (p: P) => string;
  rankBy: (p: P) => number;
}

interface RepLeaderboardProps<P extends { name: string }> {
  titlePrefix: string;
  metrics: RepMetricOption<P>[];
  metricKey: string;
  onMetricChange: (key: string) => void;
  people: P[];
  emptyLabel: string;
  dateRange: DateRange;
  onDateRangeChange: (r: DateRange) => void;
  overridden: boolean;
  onResetRange: () => void;
}

/**
 * Shared rep leaderboard (Part C3) — Closer, DM Setter, and Inbound Dialer all
 * render this same component with role-specific metric option lists. Rank,
 * primary figure, progress bar color, and secondary line all follow the
 * selected metric; rows spring-reorder (B5 signature moment) via `layout`.
 * The date range is independent of the page range by default (inherits it
 * until the caller passes an override), with a clear "Custom range" indicator.
 */
export function RepLeaderboard<P extends { name: string }>({
  titlePrefix,
  metrics,
  metricKey,
  onMetricChange,
  people,
  emptyLabel,
  dateRange,
  onDateRangeChange,
  overridden,
  onResetRange,
}: RepLeaderboardProps<P>) {
  // Resolved here rather than passed in: a leaderboard row is built from logged
  // activity and carries only a rep's name, so every one of the six call sites
  // would otherwise have to join names to profiles itself. Looking it up once,
  // inside the component, means they all gain faces without changing.
  const avatars = useOrgAvatars();
  const metric = metrics.find((m) => m.key === metricKey) ?? metrics[0];
  const sorted = [...people].sort((a, b) => metric.rankBy(b) - metric.rankBy(a)).slice(0, 6);
  const maxVal = Math.max(1, ...sorted.map(metric.rankBy));

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="text-sm font-semibold">
          {titlePrefix}
          <span className="font-normal text-muted-foreground"> · by {metric.label}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {overridden && (
            <button
              type="button"
              onClick={onResetRange}
              className="flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-2xs text-muted-foreground transition-colors hover:text-foreground"
            >
              Custom range <X className="h-2.5 w-2.5" />
            </button>
          )}
          <DateRangePicker value={dateRange} onChange={onDateRangeChange} />
          <Select value={metricKey} onValueChange={onMetricChange}>
            <SelectTrigger className="h-8 w-[168px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {metrics.map((m) => (
                <SelectItem key={m.key} value={m.key}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      {/* Ranked bars: each row sits on a bar sized to its share of the
          leader's figure, so the gaps between reps read at a glance. */}
      <ol className="space-y-1 p-2">
        {sorted.map((p, i) => {
          const share = Math.min(100, (metric.rankBy(p) / maxVal) * 100);
          return (
            <motion.li
              key={p.name}
              layout
              transition={SPRING.gentle}
              className="relative flex items-center gap-3 overflow-hidden rounded-md px-3 py-2"
            >
              <motion.span
                aria-hidden
                className="absolute inset-y-0 left-0 rounded-md"
                style={{
                  background: `color-mix(in oklch, ${SPECTRUM_VAR[metric.spectrum]} ${i === 0 ? 26 : 16}%, transparent)`,
                }}
                initial={false}
                animate={{ width: `${share}%` }}
                transition={SPRING.gentle}
              />
              <span
                className={`relative w-4 shrink-0 text-right text-xs tabular-nums ${
                  i === 0 ? "font-semibold text-foreground" : "text-muted-foreground"
                }`}
              >
                {i + 1}
              </span>
              <span className="relative">
                <AvatarInitials name={p.name} photoUrl={avatarFor(avatars, p.name)} size="sm" />
              </span>
              <span className="relative min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
              <span className="relative shrink-0 text-right">
                <span className="block text-sm font-semibold tabular-nums">
                  {metric.primary(p)}
                </span>
                <span className="block text-2xs text-muted-foreground">{metric.secondary(p)}</span>
              </span>
            </motion.li>
          );
        })}
        {sorted.length === 0 && (
          <li className="p-8 text-center text-xs text-muted-foreground">{emptyLabel}</li>
        )}
      </ol>
    </div>
  );
}
