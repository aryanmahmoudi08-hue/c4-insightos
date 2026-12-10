import { Breakdown } from "@/lib/content-dash/types";
import { formatPercent } from "@/lib/content-dash/format";
import Panel from "./Panel";

interface BreakdownListProps {
  title: string;
  subtitle?: string;
  items: Breakdown[];
  color: string;
  emptyLabel?: string;
}

export default function BreakdownList({
  title,
  subtitle,
  items,
  color,
  emptyLabel = "Not reported for this account.",
}: BreakdownListProps) {
  const max = Math.max(...items.map((i) => i.share), 0);
  return (
    <Panel title={title} subtitle={subtitle}>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ul className="space-y-2.5">
          {items.map((item) => (
            <li key={item.label}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate text-foreground">{item.label}</span>
                <span className="tabular-nums text-muted-foreground">
                  {formatPercent(item.share)}
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${max > 0 ? (item.share / max) * 100 : 0}%`,
                    backgroundColor: color,
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
