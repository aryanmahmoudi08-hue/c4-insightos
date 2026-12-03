import { normalizeCloserDisposition } from "@/lib/operating-workflows";
import { PhoneCall } from "lucide-react";
import { GlassTableShell, Pagination } from "@/components/glass-table";
import { EmptyState } from "@/components/empty-state";
import { CHIP_TONE_CLASSES } from "@/components/ui/badge";
import { STATUS_LABEL, STATUS_TONE_KEY } from "./closer-shared";
import type { CloserPageState } from "./use-closer-page";

/** The Closer Input Log table of every logged call. */
export function CloserInputLog({ p }: { p: CloserPageState }) {
  const { callsPage, setCallsPage, callsPageCount, pagedCalls, callsTotal, callsPageSize } = p;
  return (
    <GlassTableShell
      toolbar={
        <div className="text-2xs uppercase tracking-wider text-muted-foreground font-semibold">
          Closer Input · {callsTotal} calls
        </div>
      }
      footer={
        callsTotal > 0 ? (
          <Pagination
            page={callsPage}
            pageCount={callsPageCount}
            onPage={setCallsPage}
            total={callsTotal}
            pageSize={callsPageSize}
          />
        ) : undefined
      }
    >
      <table className="w-full text-sm">
        <thead className="sticky-thead bg-muted/40 text-2xs uppercase tracking-wider text-muted-foreground">
          <tr>
            <th className="text-left p-2.5">Closer Name</th>
            <th className="text-left p-2.5">Date Of Call</th>
            <th className="text-left p-2.5">Lead Email</th>
            <th className="text-left p-2.5">Call Summary</th>
            <th className="text-center p-2.5">Offer</th>
            <th className="text-left p-2.5">Lead Status</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Cash Collected</th>
            <th className="text-right p-2.5 font-sans tabular-nums">Total Revenue</th>
            <th className="text-left p-2.5">Call Recording</th>
          </tr>
        </thead>
        <tbody>
          {pagedCalls.map((c) => (
            <tr key={c.id} className="border-t border-border/70 hover:bg-muted/20">
              <td className="p-2.5 font-medium">{c.closer_name || "—"}</td>
              <td className="p-2.5 text-xs text-muted-foreground">
                {c.scheduled_for ? new Date(c.scheduled_for).toLocaleDateString() : "—"}
              </td>
              <td className="p-2.5 text-xs">{c.lead_email || c.leads?.email || "—"}</td>
              <td className="p-2.5 text-xs text-muted-foreground max-w-[280px] truncate">
                {c.call_summary || "—"}
              </td>
              <td className="p-2.5 text-center font-mono">{c.offer_made ? "TRUE" : "FALSE"}</td>
              <td className="p-2.5">
                <span
                  className={`rounded px-1.5 py-0.5 text-3xs uppercase tracking-wide ${CHIP_TONE_CLASSES[STATUS_TONE_KEY[c.status] ?? "default"]}`}
                >
                  {STATUS_LABEL[c.status] ??
                    normalizeCloserDisposition(c.status, c.closed, c.offer_made)}
                </span>
              </td>
              <td className="p-2.5 text-right font-sans tabular-nums text-[color:var(--color-success)]">
                {c.cash_collected_cents
                  ? "$" + (c.cash_collected_cents / 100).toLocaleString()
                  : "—"}
              </td>
              <td className="p-2.5 text-right font-sans tabular-nums">
                {c.contract_value_cents
                  ? "$" + (c.contract_value_cents / 100).toLocaleString()
                  : "—"}
              </td>
              <td className="p-2.5 text-xs">
                {c.recording_url ? (
                  <a
                    className="text-primary hover:underline"
                    href={c.recording_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Link
                  </a>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
          {callsTotal === 0 && (
            <tr>
              <td colSpan={9}>
                <EmptyState
                  icon={<PhoneCall className="h-4 w-4" />}
                  title="No calls in this date range"
                  description="Log your first call."
                />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </GlassTableShell>
  );
}
