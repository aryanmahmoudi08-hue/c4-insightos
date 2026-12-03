import { GlassTableShell, Pagination } from "@/components/glass-table";
import { EmptyState } from "@/components/empty-state";
import { ClipboardList } from "lucide-react";
import type { ActivityModuleState } from "./use-activity-module";

/** The setter or dialer input log table of every logged day. */
export function ActivityInputLog({ p }: { p: ActivityModuleState }) {
  const { isDialer, page, setPage, pageCount, pagedRows, totalRows, pageSize } = p;
  return (
    <GlassTableShell
      toolbar={
        <div className="text-2xs uppercase tracking-wider text-muted-foreground font-semibold">
          {isDialer ? "Inbound Dialer Input" : "DM Setter Input"} · {totalRows} rows
        </div>
      }
      footer={
        totalRows > 0 ? (
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={setPage}
            total={totalRows}
            pageSize={pageSize}
          />
        ) : undefined
      }
    >
      <table className="w-full text-sm">
        <thead className="sticky-thead bg-muted/40 text-2xs uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="text-left p-2.5">Name</th>
            <th className="text-left p-2.5">Date</th>
            <th className="text-left p-2.5">Source</th>
            {isDialer ? (
              <>
                <th className="text-right p-2.5 font-sans tabular-nums">Dials</th>
                <th className="text-right p-2.5 font-sans tabular-nums">Conn</th>
              </>
            ) : (
              <>
                <th className="text-right p-2.5 font-sans tabular-nums">Contacted</th>
                <th className="text-right p-2.5 font-sans tabular-nums">Links</th>
              </>
            )}
            <th className="text-right p-2.5 font-sans tabular-nums">Qual Convos</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Sets</th>
            <th className="text-right p-2.5 font-sans tabular-nums">On Cal</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Live</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Closes</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Downsells</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Cash</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Revenue</th>
            <th className="text-center p-2.5">Rate</th>
            <th className="text-left p-2.5">Objections</th>
            <th className="text-left p-2.5">Notes</th>
          </tr>
        </thead>
        <tbody>
          {pagedRows.map((r) => (
            <tr key={r.id} className="border-t border-border/70 hover:bg-muted/20">
              <td className="p-2.5 font-medium">{r.team_member_name}</td>
              <td className="p-2.5 text-xs text-muted-foreground">{r.activity_date}</td>
              <td className="p-2.5 text-xs">
                {r.lead_source ? (
                  <span className="rounded bg-muted px-1.5 py-0.5 text-3xs uppercase">
                    {r.lead_source}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              {isDialer ? (
                <>
                  <td className="p-2.5 text-right font-sans tabular-nums">{r.dials ?? 0}</td>
                  <td className="p-2.5 text-right font-sans tabular-nums">{r.connections ?? 0}</td>
                </>
              ) : (
                <>
                  <td className="p-2.5 text-right font-sans tabular-nums">
                    {r.leads_contacted ?? 0}
                  </td>
                  <td className="p-2.5 text-right font-sans tabular-nums">{r.links_sent ?? 0}</td>
                </>
              )}
              <td className="p-2.5 text-right font-sans tabular-nums">{r.qualified_convos ?? 0}</td>
              <td className="p-2.5 text-right font-sans tabular-nums">{r.sets ?? 0}</td>
              <td className="p-2.5 text-right font-sans tabular-nums">
                {r.calls_on_calendar ?? 0}
              </td>
              <td className="p-2.5 text-right font-sans tabular-nums">{r.live_calls ?? 0}</td>
              <td className="p-2.5 text-right font-sans tabular-nums">{r.closes ?? 0}</td>
              <td className="p-2.5 text-right font-sans tabular-nums">{r.downsells ?? 0}</td>
              <td className="p-2.5 text-right font-sans tabular-nums text-[color:var(--color-success)]">
                ${((r.cash_collected_cents ?? 0) / 100).toLocaleString()}
              </td>
              <td className="p-2.5 text-right font-sans tabular-nums">
                ${((r.total_revenue_cents ?? 0) / 100).toLocaleString()}
              </td>
              <td className="p-2.5 text-center">
                {r.rate_today ?? <span className="text-muted-foreground">—</span>}
              </td>
              <td className="p-2.5 text-xs text-muted-foreground max-w-[180px] truncate">
                {r.objections ?? "—"}
              </td>
              <td className="p-2.5 text-xs text-muted-foreground max-w-[200px] truncate">
                {r.notes ?? "—"}
              </td>
            </tr>
          ))}
          {totalRows === 0 && (
            <tr>
              <td colSpan={16}>
                <EmptyState
                  icon={<ClipboardList className="h-4 w-4" />}
                  title="No entries in this date range"
                  description="Log your first day to start tracking."
                />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </GlassTableShell>
  );
}
