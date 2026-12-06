/** The Inbox's left column: new leads to claim, your leads, or everything. */
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { secondsLeft } from "@/lib/lead-claims";
import type { InboxRow, InboxView } from "@/lib/conversation.server";

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

function ClaimTag({ row, me }: { row: InboxRow; me: string | undefined }) {
  const c = row.claim;
  if (c.state === "open")
    return (
      <span className="rounded-full bg-accent/15 px-1.5 text-3xs font-medium text-foreground">
        New
      </span>
    );
  if (c.state === "dm")
    return <span className="text-3xs text-muted-foreground">DM · {c.name ?? "setter"}</span>;
  const mine = c.userId === me;
  if (c.state === "holding") {
    const left = secondsLeft(c) ?? 0;
    return (
      <span className="text-3xs tabular-nums text-muted-foreground">
        {mine ? "You" : (c.ownerName ?? "Claimed")} · {Math.ceil(left / 60)}m left
      </span>
    );
  }
  if (c.state === "expired")
    return (
      <span className="rounded-full bg-[color:var(--color-warning)]/15 px-1.5 text-3xs text-foreground">
        Claimable
      </span>
    );
  return (
    <span className="text-3xs text-muted-foreground">
      {mine ? "Yours" : (c.ownerName ?? "Owned")}
    </span>
  );
}

export function InboxList({
  view,
  onView,
  rows,
  loading,
  selected,
  onSelect,
  isManager,
}: {
  view: InboxView;
  onView: (v: InboxView) => void;
  rows: InboxRow[];
  loading: boolean;
  selected: string | undefined;
  onSelect: (leadId: string) => void;
  isManager: boolean;
}) {
  const { user } = useAuth();
  const tabs: [InboxView, string][] = [
    ["new", "New leads"],
    ["mine", "Mine"],
    ...(isManager ? ([["all", "All"]] as [InboxView, string][]) : []),
  ];
  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex gap-1 border-b border-border p-2">
        {tabs.map(([v, label]) => (
          <button
            key={v}
            type="button"
            onClick={() => onView(v)}
            aria-pressed={view === v}
            className={cn(
              "flex-1 rounded-md px-2 py-1.5 text-xs",
              view === v
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="grid place-items-center p-8">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : !rows.length ? (
          <p className="p-6 text-center text-xs text-muted-foreground">
            {view === "new"
              ? "No new leads waiting. New opt-ins from the last 14 days show here until someone claims them."
              : view === "mine"
                ? "No leads yours yet. Claim one from New leads."
                : "No conversations yet."}
          </p>
        ) : (
          rows.map((r) => (
            <button
              key={r.leadId}
              type="button"
              onClick={() => onSelect(r.leadId)}
              className={cn(
                "grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 border-b border-border px-3 py-2.5 text-left transition-colors hover:bg-muted/40",
                selected === r.leadId && "bg-muted/60 shadow-[inset_3px_0_0_var(--color-accent)]",
              )}
            >
              <span className="truncate text-sm font-medium">{r.name}</span>
              <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                {r.unread > 0 && (
                  <span className="rounded-full bg-accent px-1.5 text-3xs font-semibold text-accent-foreground">
                    {r.unread}
                  </span>
                )}
                {ago(view === "new" ? r.createdAt : r.lastAt)}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {r.preview ?? (r.booked ? "Call booked · no messages yet" : "No messages yet")}
              </span>
              <span className="justify-self-end">
                <ClaimTag row={r} me={user?.id} />
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
