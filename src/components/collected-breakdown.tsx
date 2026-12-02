import { useState } from "react";
import type { GroupTotal } from "@/lib/payments-ledger";
import { ProcessorMark } from "@/components/processor-logo";
import { cn } from "@/lib/utils";

export type BreakdownGroup = {
  key: "processor" | "type" | "tier" | "plan";
  label: string;
  rows: GroupTotal[];
};

/**
 * Collected cash split one way at a time — processor, payment type, ticket
 * tier or PIF vs. plan — instead of four cards side by side. Each row's bar
 * is its share of the collected total in this range.
 */
export function CollectedBreakdown({
  groups,
  money,
}: {
  groups: BreakdownGroup[];
  money: (cents: number) => string;
}) {
  const firstWithData = groups.find((g) => g.rows.length)?.key ?? groups[0].key;
  const [picked, setPicked] = useState<BreakdownGroup["key"] | null>(null);
  const active = groups.find((g) => g.key === (picked ?? firstWithData)) ?? groups[0];
  const total = active.rows.reduce((s, r) => s + r.totalCents, 0);
  const rows = [...active.rows].sort((a, b) => b.totalCents - a.totalCents);

  return (
    <div className="rounded-xl border border-border bg-card/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Collected by
        </div>
        <div role="tablist" className="flex rounded-lg border border-border p-0.5">
          {groups.map((g) => (
            <button
              key={g.key}
              type="button"
              role="tab"
              aria-selected={g.key === active.key}
              onClick={() => setPicked(g.key)}
              className={cn(
                "rounded-md px-2.5 py-1 text-2xs font-medium transition-colors",
                g.key === active.key
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {g.label}
            </button>
          ))}
        </div>
      </div>

      {rows.length ? (
        <ul className="mt-3 space-y-2">
          {rows.map((r) => {
            const share = total > 0 ? r.totalCents / total : 0;
            return (
              <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1">
                <span className="flex min-w-0 items-center gap-2 text-xs">
                  {active.key === "processor" && r.key !== "unlogged" && (
                    <ProcessorMark processor={r.key} size={16} />
                  )}
                  <span className="truncate">{r.label}</span>
                  <span className="text-3xs tabular-nums text-muted-foreground">
                    {r.count} {r.count === 1 ? "payment" : "payments"}
                  </span>
                </span>
                <span className="text-right text-xs font-medium tabular-nums">
                  {money(r.totalCents)}
                  <span className="ml-2 inline-block w-9 text-3xs font-normal text-muted-foreground">
                    {Math.round(share * 100)}%
                  </span>
                </span>
                <span className="col-span-2 h-1 overflow-hidden rounded-full bg-muted/40">
                  <span
                    className="block h-full rounded-full bg-[color:var(--spectrum-hot)]"
                    style={{ width: `${share * 100}%` }}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          {active.key === "tier"
            ? "No ticket tier set on the payments in this range."
            : active.key === "plan"
              ? "No deals classified as PIF or payment plan in this range."
              : "No cash collected in this range."}
        </p>
      )}
    </div>
  );
}
