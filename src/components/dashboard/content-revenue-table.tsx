import { PlatformIcon } from "@/components/platform-icon";
import { fmt } from "./dashboard-shared";
import type { DashboardState } from "./use-dashboard";

/** The per-content table (views through cash) under Revenue by Source. */
export function ContentRevenueTable({ dash }: { dash: DashboardState }) {
  const { money, setHubSelected, attributionRows } = dash;
  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border/70 text-left text-2xs uppercase tracking-wider text-muted-foreground">
              <th className="px-4 py-2 font-medium">Content</th>
              <th className="px-3 py-2 text-right font-medium">Views</th>
              <th className="px-3 py-2 text-right font-medium">Leads</th>
              <th className="px-3 py-2 text-right font-medium">Booked</th>
              <th className="px-3 py-2 text-right font-medium">Shows</th>
              <th className="px-3 py-2 text-right font-medium">Closes</th>
              <th className="px-3 py-2 text-right font-medium">Cash</th>
              <th className="px-4 py-2 text-right font-medium">Revenue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {attributionRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-xs text-muted-foreground">
                  No attributed content activity in this range for this model.
                </td>
              </tr>
            ) : (
              attributionRows.map((row) => (
                <tr
                  key={row.contentId}
                  className="cursor-pointer hover:bg-muted/20"
                  onClick={() =>
                    setHubSelected({
                      kind: "attribution",
                      contentId: row.contentId,
                      label: row.title,
                    })
                  }
                >
                  <td className="px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <PlatformIcon
                        platform={row.platform}
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      />
                      <span className="truncate text-sm font-medium">{row.title}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-xs tabular-nums">
                    {fmt(row.views)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-xs tabular-nums">
                    {fmt(row.leads)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-xs tabular-nums">
                    {fmt(row.booked)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-xs tabular-nums">
                    {fmt(row.showed)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans text-xs tabular-nums">
                    {fmt(row.closes)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-sans tabular-nums text-sm font-semibold text-foreground">
                    {money(row.cashCents)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-sans text-xs tabular-nums">
                    {money(row.revenueCents)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {attributionRows.length > 0 && (
        <div className="border-t border-border/70 px-4 py-2 text-3xs text-muted-foreground">
          Booked/Shows reflect each call's own logged source and stay the same across every
          attribution model above — they're a direct call-level fact, not a multi-touch credit.
        </div>
      )}
    </div>
  );
}
