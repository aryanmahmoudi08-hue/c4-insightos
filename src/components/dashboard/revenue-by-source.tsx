import { PlatformIcon } from "@/components/platform-icon";
import { Link } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { ATTRIBUTION_MODEL_LABELS } from "@/lib/content-attribution";
import { fmt } from "./dashboard-shared";
import type { DashboardState } from "./use-dashboard";

/** Revenue by Source breakdown. */
export function RevenueBySource({ dash }: { dash: DashboardState }) {
  const { money, attributionModel, revenueBySourceRows } = dash;
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-foreground">Revenue by Source</div>
          <div className="text-2xs text-muted-foreground">
            {`${ATTRIBUTION_MODEL_LABELS[attributionModel]} basis${attributionModel === "assisted_touch" ? " — assisted credit, not direct revenue credit" : ""}`}
          </div>
        </div>
        <Link
          to="/attribution"
          search={{ model: attributionModel }}
          className="shrink-0 whitespace-nowrap text-xs text-primary hover:underline"
        >
          Explore Attribution →
        </Link>
      </div>
      {revenueBySourceRows.length === 0 ? (
        <div className="py-4 text-center text-xs text-muted-foreground">
          No attributed revenue by source for this model in range.
        </div>
      ) : (
        <div className="divide-y divide-border/70">
          {revenueBySourceRows.map((row) => (
            <div
              key={row.platform}
              className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
            >
              <div className="flex min-w-0 items-center gap-2">
                <PlatformIcon
                  platform={row.platform}
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate text-sm font-medium">{row.platform}</span>
                <span
                  className={cn(
                    "shrink-0 text-3xs font-semibold uppercase tracking-wider",
                    row.strength === "high"
                      ? "text-spectrum-hot"
                      : row.strength === "medium"
                        ? "text-spectrum-mid"
                        : "text-muted-foreground",
                  )}
                >
                  {row.strength} confidence
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-4 font-sans text-xs tabular-nums">
                <span className="text-muted-foreground">{fmt(row.closes)} closes</span>
                <span className="text-muted-foreground">{money(row.revenueCents)} rev</span>
                <span className="font-semibold text-foreground">{money(row.cashCents)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
