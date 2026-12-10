import { useContext } from "react";
import { HasPriorPeriod } from "./prior-period";
import { Compare } from "@/lib/content-dash/types";

import { ValueFormat, change, formatPercent, formatValue } from "@/lib/content-dash/format";

interface KpiCardProps {
  label: string;
  value: Compare;
  format?: ValueFormat;
  hint?: string;
  /** For numbers where going up is bad (lost followers, skip rate). */
  lowerIsBetter?: boolean;
  /** Show the change as percentage points instead of a relative % (for rates). */
  pointsChange?: boolean;
}

/** Ascend OS's change pill: green/red text with a faint wash, arrow first. Renders nothing without a baseline. */
export function Delta({
  value,
  lowerIsBetter,
  pointsChange,
}: {
  value: Compare;
  lowerIsBetter?: boolean;
  pointsChange?: boolean;
}) {
  const hasPrior = useContext(HasPriorPeriod);
  const { current, previous } = value;
  if (!hasPrior) return null;
  let diff: number | null;
  let text: string;
  if (pointsChange) {
    diff = current === null || previous === null ? null : current - previous;
    text = diff === null ? "" : `${Math.abs(diff * 100).toFixed(1)} pts`;
  } else {
    diff = change(current, previous);
    text = diff === null ? "" : formatPercent(Math.abs(diff));
  }
  if (diff === null) return null;
  if (Math.abs(diff) < 0.0005)
    return <span className="delta-pill bg-muted text-muted-foreground">0%</span>;
  const up = diff > 0;
  const good = lowerIsBetter ? !up : up;
  return (
    <span
      className={`delta-pill ${good ? "bg-success/[0.12] text-success" : "bg-destructive/[0.12] text-destructive"}`}
    >
      <span aria-hidden>{up ? "↑" : "↓"}</span>
      {text}
    </span>
  );
}

export default function KpiCard({
  label,
  value,
  format = "number",
  hint,
  lowerIsBetter,
  pointsChange,
}: KpiCardProps) {
  const tracked = value.current !== null;
  const hasPrior = useContext(HasPriorPeriod);
  return (
    <div className="flex flex-col rounded-lg border border-border bg-card" title={hint}>
      <div className="flex items-start justify-between gap-2.5 px-4 pt-3.5">
        <span className="min-w-0 text-xs font-medium leading-snug text-muted-foreground">
          {label}
        </span>
        {tracked && (
          <Delta value={value} lowerIsBetter={lowerIsBetter} pointsChange={pointsChange} />
        )}
      </div>
      <div className="px-4 pb-3.5 pt-2.5">
        {tracked ? (
          <>
            <p className="text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums text-foreground">
              {formatValue(value.current, format)}
            </p>
            <p className="mt-1.5 text-2xs text-muted-foreground">
              {!hasPrior || value.previous === null
                ? "No earlier period"
                : `vs ${formatValue(value.previous, format)} prior`}
            </p>
          </>
        ) : (
          <>
            <p className="text-base font-medium leading-snug text-muted-foreground">Not tracked</p>
            <p className="mt-1.5 text-2xs text-muted-foreground">
              This channel doesn&apos;t report it
            </p>
          </>
        )}
      </div>
    </div>
  );
}
