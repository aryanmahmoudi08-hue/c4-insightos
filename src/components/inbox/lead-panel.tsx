/** The Inbox's right column: who the lead is, where they are, and their money. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { getConversationFn, listClaimersFn, reassignLeadFn } from "@/lib/conversation.functions";
import { formatPhone, toE164 } from "@/lib/comms/phone";
import { LEAD_STATUS_LABELS } from "@/lib/comms/sms-audience";
import type { ConversationResult } from "@/lib/conversation.server";

const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—";
const usd = (cents: number) =>
  `$${(cents / 100).toLocaleString(undefined, { maximumFractionDigits: cents % 100 ? 2 : 0 })}`;

export function LeadPanel({
  orgId,
  leadId,
  isManager,
  demo,
  onOpenLead,
}: {
  orgId: string;
  leadId: string;
  isManager: boolean;
  /** Clicking the name opens the lead pop-up. */
  onOpenLead?: () => void;
  /** Mock Data: show this fixture, and offer nothing that would write. */
  demo?: ConversationResult | null;
}) {
  const isDemo = demo !== undefined;
  const qc = useQueryClient();
  const get = useServerFn(getConversationFn);
  const listClaimers = useServerFn(listClaimersFn);
  const reassign = useServerFn(reassignLeadFn);
  const q = useQuery({
    queryKey: ["conversation", orgId, leadId],
    enabled: !isDemo,
    queryFn: () => get({ data: { orgId, leadId } }),
    refetchInterval: 15_000,
  });
  const reps = useQuery({
    queryKey: ["claimers", orgId],
    enabled: isManager && !isDemo,
    queryFn: () => listClaimers({ data: { orgId } }),
  });
  const hand = useMutation({
    mutationFn: (toUserId: string) => reassign({ data: { orgId, leadId, toUserId } }),
    onSuccess: () => {
      toast.success("Handed over");
      qc.invalidateQueries({ queryKey: ["conversation", orgId, leadId] });
      qc.invalidateQueries({ queryKey: ["inbox", orgId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const d = isDemo ? demo : q.data;
  if (!d) return null;
  const s = d.thread?.summary;
  const rows: [string, string][] = [
    [
      "Status",
      d.lead.stage ??
        (d.lead.status
          ? (LEAD_STATUS_LABELS[d.lead.status as keyof typeof LEAD_STATUS_LABELS] ??
            d.lead.status.replace(/_/g, " "))
          : "—"),
    ],
    [
      "Owner",
      d.claim.state === "open"
        ? "Nobody yet"
        : d.claim.state === "dm"
          ? `${d.claim.name ?? "A setter"} (DM)`
          : (d.claim.ownerName ?? "A rep"),
    ],
  ];
  if (d.thread) {
    rows.push(["Phone", d.lead.phone ? formatPhone(toE164(d.lead.phone) ?? d.lead.phone) : "—"]);
    rows.push(["Email", d.lead.email ?? "—"]);
    rows.push([
      "Texts",
      d.thread.optedOut ? "Opted out" : d.thread.hasReplied ? "Has replied" : "Hasn't replied yet",
    ]);
  }

  return (
    <div className="space-y-5 overflow-y-auto p-4 text-xs">
      <div>
        <div className="mb-1.5 text-2xs text-muted-foreground">Lead</div>
        {onOpenLead ? (
          <button
            type="button"
            onClick={onOpenLead}
            className="mb-2 block max-w-full truncate text-left text-sm font-semibold underline-offset-2 hover:underline"
            title="Open this lead"
          >
            {d.lead.name}
          </button>
        ) : (
          <div className="mb-2 text-sm font-semibold">{d.lead.name}</div>
        )}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="truncate text-right">{v}</dd>
            </div>
          ))}
        </dl>
        {!isDemo && (
          <Link
            to="/leads"
            search={{ leadId }}
            className="mt-2 inline-block text-2xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            Open in Leads
          </Link>
        )}
      </div>

      {s && (
        <div>
          <div className="mb-1.5 text-2xs text-muted-foreground">Journey</div>
          <ul className="space-y-1">
            {(
              [
                ["First seen", s.firstTouch],
                ["Applied", s.applied],
                ["Booked", s.booked],
                ["Showed", s.showed],
                ["Closed", s.closed],
              ] as const
            ).map(([k, v]) => (
              <li key={k} className="flex justify-between gap-2">
                <span className={v ? "" : "text-muted-foreground"}>{k}</span>
                <span className="tabular-nums text-muted-foreground">{day(v)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {s && (s.contractCents != null || s.paidCents > 0) && (
        <div>
          <div className="mb-1.5 text-2xs text-muted-foreground">Money</div>
          <div>
            <span className="font-semibold tabular-nums">{usd(s.paidCents)}</span>
            {s.contractCents != null ? (
              <span className="text-muted-foreground"> of {usd(s.contractCents)} paid</span>
            ) : (
              <span className="text-muted-foreground"> paid · deal value not recorded</span>
            )}
          </div>
          {s.contractCents ? (
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-accent"
                style={{ width: `${Math.min(100, (s.paidCents / s.contractCents) * 100)}%` }}
              />
            </div>
          ) : null}
          {s.nextDue && (
            <div className="mt-1 text-2xs text-muted-foreground">
              Next payment due {day(s.nextDue)}
            </div>
          )}
        </div>
      )}

      {isManager && !isDemo && d.claim.state !== "dm" && (reps.data?.length ?? 0) > 0 && (
        <div>
          <label htmlFor="hand-to" className="mb-1.5 block text-2xs text-muted-foreground">
            Hand this lead to
          </label>
          <select
            id="hand-to"
            value=""
            disabled={hand.isPending}
            onChange={(e) => e.target.value && hand.mutate(e.target.value)}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="">Pick a setter or dialer…</option>
            {reps.data!.map((r) => (
              <option key={r.userId} value={r.userId}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
