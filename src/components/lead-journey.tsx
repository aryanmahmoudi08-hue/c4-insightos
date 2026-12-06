import { useQuery } from "@tanstack/react-query";
import {
  ArrowRightLeft,
  CircleDollarSign,
  FileText,
  Film,
  MousePointerClick,
  PhoneCall,
  Sparkles,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { buildLeadJourney, type JourneyInput, type JourneyKind } from "@/lib/lead-journey";
import { loadJourney } from "@/lib/lead-journey-load";
import { cn } from "@/lib/utils";

// Several of these tables are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabase as any;

type LeadLike = JourneyInput["lead"] & { id: string };

const ICON: Record<JourneyKind, typeof Film> = {
  source: Sparkles,
  touch: Film,
  apply: FileText,
  call: PhoneCall,
  stage: ArrowRightLeft,
  payment: CircleDollarSign,
  event: MousePointerClick,
};

const usd = (cents: number) =>
  `$${(cents / 100).toLocaleString(undefined, { maximumFractionDigits: cents % 100 ? 2 : 0 })}`;
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;

const MOCK = (lead: LeadLike): JourneyInput => {
  const t = (d: number, h = 12) => new Date(Date.now() - d * 86400e3 + h * 3600e3).toISOString();
  return {
    lead: { ...lead, first_touch_at: t(12, 9), created_at: t(11) },
    repName: "Jordan",
    touches: [
      {
        touched_at: t(12, 8),
        touch_type: "viewed",
        title: "How I passed my first funded account",
        platform: "instagram",
      },
    ],
    linkClicks: [{ clicked_at: t(11, 10), label: "Free training VSL · Instagram DM" }],
    events: [{ event_type: "precall_video_watched", occurred_at: t(9) }],
    calls: [
      {
        id: "1",
        created_at: t(11, 14),
        scheduled_for: t(8, 17),
        status: "completed",
        showed: true,
        closed: true,
        cancelled: false,
        closer_name: "Sam",
      },
    ],
    activities: [
      { occurred_at: t(8, 18), title: "Moved to Closed", activity_type: "pipeline_stage_changed" },
    ],
    client: {
      contract_value_cents: 600000,
      invested_to_date_cents: null,
      installments_remaining: 2,
      installment_amount_cents: 150000,
      expected_next_payment_date: new Date(Date.now() + 20 * 86400e3).toISOString().slice(0, 10),
      payment_plan: "4-pay",
      offer_name: "Mentorship",
      start_date: t(8).slice(0, 10),
    },
    payments: [
      {
        collected_at: t(8, 18),
        created_at: t(8),
        amount_cents: 150000,
        status: "succeeded",
        processor: "stripe",
        payment_type: "deposit",
      },
      {
        collected_at: t(1),
        created_at: t(1),
        amount_cents: 150000,
        status: "succeeded",
        processor: "stripe",
        payment_type: null,
      },
    ],
  };
};

/** The lead's whole history, oldest first, with a money summary on top. */
export function LeadJourney({
  orgId,
  lead,
  devBypass,
}: {
  orgId: string | undefined;
  lead: LeadLike;
  devBypass: boolean;
}) {
  const q = useQuery({
    queryKey: ["lead-journey", lead.id, devBypass],
    enabled: devBypass || !!orgId,
    queryFn: () => (devBypass ? Promise.resolve(MOCK(lead)) : loadJourney(sb, orgId!, lead)),
  });

  if (q.isLoading) return <p className="text-xs text-muted-foreground">Loading history…</p>;
  if (q.isError || !q.data)
    return <p className="text-xs text-destructive">Couldn't load this lead's history.</p>;

  const { steps, summary } = buildLeadJourney(q.data);
  const milestones: [string, string | null][] = [
    ["First seen", day(summary.firstTouch)],
    ["Applied", day(summary.applied)],
    ["Booked", day(summary.booked)],
    ["Showed", day(summary.showed)],
    ["Closed", day(summary.closed)],
  ];

  return (
    <div className="space-y-4">
      <ol className="grid grid-cols-5 gap-1 text-center">
        {milestones.map(([label, when]) => (
          <li
            key={label}
            className={cn(
              "rounded-md border px-1 py-2",
              when ? "border-accent/40 bg-accent/5" : "border-dashed border-border",
            )}
          >
            <div className="text-3xs text-muted-foreground">{label}</div>
            <div
              className={cn("text-xs font-medium tabular-nums", !when && "text-muted-foreground")}
            >
              {when ?? "—"}
            </div>
          </li>
        ))}
      </ol>

      {summary.contractCents != null || summary.paidCents > 0 ? (
        <div className="grid grid-cols-3 gap-2 rounded-lg border border-border p-3 text-xs">
          <div>
            <div className="text-muted-foreground">Deal</div>
            <div className="text-sm font-semibold tabular-nums">
              {summary.contractCents != null ? usd(summary.contractCents) : "Not recorded"}
            </div>
            {summary.planLabel && (
              <div className="text-3xs text-muted-foreground">{summary.planLabel}</div>
            )}
          </div>
          <div>
            <div className="text-muted-foreground">Paid</div>
            <div className="text-sm font-semibold tabular-nums">{usd(summary.paidCents)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Left to pay</div>
            <div className="text-sm font-semibold tabular-nums">
              {summary.leftCents != null ? usd(summary.leftCents) : "—"}
            </div>
            {summary.nextDue && (
              <div className="text-3xs text-muted-foreground">Next due {day(summary.nextDue)}</div>
            )}
          </div>
        </div>
      ) : null}

      <ol className="relative space-y-3 border-l border-border pl-5">
        {steps.map((s, i) => {
          const Icon = ICON[s.kind];
          return (
            <li key={i} className="relative">
              <span
                className={cn(
                  "absolute -left-[29px] top-0 grid h-[18px] w-[18px] place-items-center rounded-full border bg-background",
                  s.tone === "good"
                    ? "border-[color:var(--color-success)] text-[color:var(--color-success)]"
                    : s.tone === "bad"
                      ? "border-destructive text-destructive"
                      : "border-border text-muted-foreground",
                )}
              >
                <Icon className="h-2.5 w-2.5" />
              </span>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-xs font-medium">{s.title}</span>
                <span className="shrink-0 text-3xs tabular-nums text-muted-foreground">
                  {new Date(s.at).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              {(s.detail || s.amountCents != null) && (
                <div className="text-3xs text-muted-foreground">
                  {[s.amountCents != null ? usd(s.amountCents) : null, s.detail]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
