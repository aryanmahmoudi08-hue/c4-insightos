import { ValueFormat, formatValue } from "@/lib/content-dash/format";

export interface FormatMetric<T> {
  label: string;
  format: ValueFormat;
  /** Average per item in the group; items returning null are skipped. */
  value: (item: T) => number | null;
}

interface FormatTableProps<T> {
  items: T[];
  groupOf: (item: T) => string;
  metrics: FormatMetric<T>[];
  color: string;
}

/** "Which kind of post works best": averages per format (reel vs carousel, document vs image, …). */
export default function FormatTable<T>({ items, groupOf, metrics, color }: FormatTableProps<T>) {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(groupOf(item), [...(groups.get(groupOf(item)) ?? []), item]);
  const rows = Array.from(groups.entries())
    .map(([label, list]) => ({
      label,
      count: list.length,
      values: metrics.map((m) => {
        const vals = list.map(m.value).filter((v): v is number => v !== null && Number.isFinite(v));
        return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
      }),
    }))
    .sort((a, b) => b.count - a.count);

  if (rows.length === 0)
    return <p className="text-sm text-muted-foreground">No posts in this period.</p>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[520px] text-sm">
        <thead>
          <tr className="border-b border-border">
            <th className="px-2.5 py-2 text-left text-2xs font-medium text-muted-foreground">
              Format
            </th>
            <th className="px-2.5 py-2 text-right text-2xs font-medium text-muted-foreground">
              Posts
            </th>
            {metrics.map((m) => (
              <th
                key={m.label}
                className="px-2.5 py-2 text-right text-2xs font-medium text-muted-foreground"
              >
                {m.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-b border-border last:border-0">
              <td className="px-2.5 py-2 text-foreground">
                <span className="inline-flex items-center gap-2">
                  <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: color }} />
                  {row.label}
                </span>
              </td>
              <td className="px-2.5 py-2 text-right tabular-nums text-muted-foreground">
                {row.count}
              </td>
              {row.values.map((v, i) => {
                const col = rows.map((r) => r.values[i]).filter((x): x is number => x !== null);
                const best = col.length > 1 && v !== null && v === Math.max(...col);
                return (
                  <td
                    key={metrics[i].label}
                    className={`px-2.5 py-2 text-right tabular-nums ${best ? "font-semibold text-foreground" : "text-foreground/80"}`}
                  >
                    {formatValue(v, metrics[i].format)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
