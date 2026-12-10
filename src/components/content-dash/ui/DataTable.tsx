import { ReactNode, useMemo, useState } from "react";

export interface Column<T> {
  key: string;
  label: string;
  /** Sort value. Null sorts last whichever way the column is sorted. */
  sortValue?: (row: T) => number | string | null;
  render: (row: T) => ReactNode;
  align?: "left" | "right";
  hint?: string;
  width?: string;
}

interface DataTableProps<T> {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  rowHref?: (row: T) => string | null;
  defaultSort: string;
  emptyLabel?: string;
  maxRows?: number;
}

export default function DataTable<T>({
  rows,
  columns,
  rowKey,
  rowHref,
  defaultSort,
  emptyLabel = "Nothing in this period.",
  maxRows = 25,
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState(defaultSort);
  const [desc, setDesc] = useState(true);
  const [showAll, setShowAll] = useState(false);

  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === sortKey);
    if (!col?.sortValue) return rows;
    const get = col.sortValue;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const cmp =
        typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb));
      return desc ? -cmp : cmp;
    });
  }, [rows, columns, sortKey, desc]);

  const visible = showAll ? sorted : sorted.slice(0, maxRows);

  if (rows.length === 0) return <p className="py-6 text-sm text-muted-foreground">{emptyLabel}</p>;

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] text-sm">
          <thead>
            <tr className="border-b border-border">
              {columns.map((col) => {
                const active = col.key === sortKey;
                const sortable = Boolean(col.sortValue);
                return (
                  <th
                    key={col.key}
                    scope="col"
                    title={col.hint}
                    className={`whitespace-nowrap px-2.5 py-2 text-2xs font-medium ${
                      col.align === "right" ? "text-right" : "text-left"
                    } ${active ? "text-accent" : "text-muted-foreground"}`}
                    style={col.width ? { width: col.width } : undefined}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-foreground"
                        onClick={() => {
                          if (active) setDesc((d) => !d);
                          else {
                            setSortKey(col.key);
                            setDesc(true);
                          }
                        }}
                      >
                        {col.label}
                        <span aria-hidden className={active ? "" : "opacity-0"}>
                          {desc ? "↓" : "↑"}
                        </span>
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const href = rowHref?.(row) ?? null;
              return (
                <tr
                  key={rowKey(row)}
                  onClick={
                    href ? () => window.open(href, "_blank", "noopener,noreferrer") : undefined
                  }
                  className={`border-b border-border last:border-0 ${href ? "cursor-pointer" : ""}`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-2.5 py-2 ${col.align === "right" ? "text-right tabular-nums" : "text-left"}`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sorted.length > maxRows && (
        <button
          type="button"
          onClick={() => setShowAll((s) => !s)}
          className="mt-3 text-xs font-medium text-accent hover:underline"
        >
          {showAll ? "Show fewer" : `Show all ${sorted.length}`}
        </button>
      )}
    </div>
  );
}
