/**
 * Verified cash — money the ledger shows arrived, credited to the rep who
 * sold it (rep-credit.ts) — on the rep pages, and the admin side of it on
 * Payments: approving rep payment submissions, crediting payments nobody is
 * credited with, and each closer's reported vs verified cash.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AlertTriangle, Check, Send, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useMoney } from "@/hooks/use-money";
import { useRepCash, type RepCashReport } from "@/hooks/use-rep-cash";
import { useRepRoster } from "@/hooks/use-rep-roster";
import { KpiCard } from "@/components/kpi-card";
import { LogPaymentDialog, RepSelect } from "@/components/log-payment-dialog";
import { ProcessorName } from "@/components/processor-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { assignPaymentRepsFn, reviewSubmissionFn } from "@/lib/rep-cash.functions";
import { mockClients } from "@/lib/dev-mock-data";
import { cn } from "@/lib/utils";

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

function useOrg() {
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { devBypass, user } = useAuth();
  return { orgId, devBypass, userId: user?.id ?? null };
}

function useClientOptions(orgId: string | undefined, devBypass: boolean) {
  return useQuery({
    queryKey: ["client-options", orgId, devBypass],
    enabled: devBypass || !!orgId,
    queryFn: async () => {
      if (devBypass) return mockClients().map((c) => ({ id: c.id, full_name: c.full_name }));
      const { data, error } = await supabase
        .from("clients")
        .select("id, full_name")
        .eq("org_id", orgId!)
        .order("full_name")
        .limit(2000);
      if (error) throw error;
      return (data ?? []).map((c) => ({ id: c.id, full_name: c.full_name ?? "Unnamed client" }));
    },
  });
}

/**
 * Verified cash for a rep page, beside what they reported, with a button to
 * submit a payment for approval. `memberName` is the page's rep filter
 * (null = the whole team).
 */
export function VerifiedCashStrip({
  role,
  memberName,
}: {
  role: "closer" | "setter";
  memberName: string | null;
}) {
  const { orgId, devBypass, userId } = useOrg();
  const money = useMoney();
  const report = useRepCash();
  const roster = useRepRoster(orgId, devBypass);
  const clients = useClientOptions(orgId, devBypass);
  const [submitOpen, setSubmitOpen] = useState(false);
  const me = roster.byUser(userId);

  const { data: mySubmissions = [] } = useQuery({
    queryKey: ["payment-submissions", "mine", orgId, userId, devBypass],
    enabled: !!orgId && !!userId && !devBypass,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- payment_submissions is ahead of the generated types
      const { data, error } = await (supabase as any)
        .from("payment_submissions")
        .select("id, status, reject_reason, amount_cents, currency, created_at")
        .eq("org_id", orgId!)
        .eq("submitted_by", userId!)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        status: "pending" | "approved" | "rejected";
        reject_reason: string | null;
        amount_cents: number;
        currency: string;
      }>;
    },
  });
  const pending = mySubmissions.filter((s) => s.status === "pending").length;
  const rejected = mySubmissions.find((s) => s.status === "rejected");

  const figures = useMemo(() => {
    const r = report.data;
    if (!r) return null;
    if (role === "closer") {
      const rows = memberName
        ? r.closers.filter((c) => norm(c.name) === norm(memberName))
        : r.closers;
      const verified = rows.reduce((s, c) => s + c.verifiedCents, 0);
      const reported = rows.reduce((s, c) => s + c.reportedCents, 0);
      return { verified, reported, notReceived: Math.max(0, reported - verified) };
    }
    const reps = r.reps.filter(
      (x) => x.role !== "closer" && (!memberName || norm(x.name) === norm(memberName)),
    );
    return {
      verified: reps.reduce((s, x) => s + x.setterCents, 0),
      reported: null,
      notReceived: null,
    };
  }, [report.data, role, memberName]);

  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", role === "closer" && "lg:grid-cols-3")}>
      <KpiCard
        label="Verified cash"
        value={figures ? money(figures.verified) : report.isError ? "Couldn't load" : "…"}
        spectrum="hot"
        supporting={
          role === "closer"
            ? "Payments that arrived, credited to the closer who sold them"
            : "Payments that arrived on deals they set"
        }
      />
      {role === "closer" && (
        <KpiCard
          label="Reported, not yet received"
          value={figures?.notReceived != null ? money(figures.notReceived) : "…"}
          spectrum="mid"
          supporting={
            figures?.reported != null
              ? `${money(figures.reported)} reported on call reports`
              : undefined
          }
        />
      )}
      <div className="metric-card flex flex-col justify-between gap-3 p-4">
        <div>
          <div className="text-[13px] font-medium text-muted-foreground">Took a payment?</div>
          <p className="mt-1 text-xs text-muted-foreground">
            Venmo, Zelle, e-Transfer, wire or crypto: submit it with its reference. It counts once
            an admin approves it.
          </p>
          {(pending > 0 || rejected) && (
            <p className="mt-2 text-xs">
              {pending > 0 && <span>{pending} waiting for approval. </span>}
              {rejected && (
                <span className="text-destructive">
                  Last rejected: {rejected.reject_reason ?? "no reason given"}
                </span>
              )}
            </p>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="w-fit gap-1.5"
          onClick={() => setSubmitOpen(true)}
        >
          <Send className="h-3.5 w-3.5" />
          Submit a payment
        </Button>
      </div>
      <LogPaymentDialog
        key={me?.id ?? "none"}
        mode="submit"
        open={submitOpen}
        onOpenChange={setSubmitOpen}
        orgId={orgId}
        clients={clients.data ?? []}
        devBypass={devBypass}
        defaultCloserId={me?.role === "closer" ? me.id : ""}
        defaultSetterId={me && me.role !== "closer" ? me.id : ""}
      />
    </div>
  );
}

type Submission = {
  id: string;
  submitted_by: string;
  client_id: string;
  amount_cents: number;
  currency: string;
  collected_on: string;
  processor: string;
  reference: string | null;
  note: string | null;
  closer_member_id: string | null;
  setter_member_id: string | null;
  created_at: string;
  clients: { full_name: string | null } | null;
};

function fmtDay(iso: string) {
  return new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** Payments page, for people who can edit payments. */
export function RepCreditAdmin() {
  const { orgId, devBypass } = useOrg();
  const money = useMoney();
  const qc = useQueryClient();
  const report = useRepCash();
  const roster = useRepRoster(orgId, devBypass);
  const review = useServerFn(reviewSubmissionFn);
  const assign = useServerFn(assignPaymentRepsFn);

  const { data: submissions = [] } = useQuery({
    queryKey: ["payment-submissions", "pending", orgId, devBypass],
    enabled: !!orgId && !devBypass,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- payment_submissions is ahead of the generated types
      const { data, error } = await (supabase as any)
        .from("payment_submissions")
        .select(
          "id, submitted_by, client_id, amount_cents, currency, collected_on, processor, reference, note, closer_member_id, setter_member_id, created_at, clients(full_name)",
        )
        .eq("org_id", orgId!)
        .eq("status", "pending")
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Submission[];
    },
  });

  const refresh = () => {
    for (const key of ["payment-submissions", "rep-cash", "payments-ledger"])
      qc.invalidateQueries({ queryKey: [key] });
  };

  const decide = useMutation({
    mutationFn: (v: { id: string; decision: "approve" | "reject"; reason?: string }) =>
      review({
        data: { orgId: orgId!, submissionId: v.id, decision: v.decision, reason: v.reason },
      }),
    onSuccess: (r) => {
      toast.success(
        r.status === "approved" ? "Approved and logged." : "Rejected. The rep can see why.",
      );
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const credit = useMutation({
    mutationFn: (v: { paymentId: string; closer: string; setter: string }) =>
      devBypass
        ? Promise.resolve({ ok: true })
        : assign({
            data: {
              orgId: orgId!,
              paymentId: v.paymentId,
              closerMemberId: v.closer || null,
              setterMemberId: v.setter || null,
            },
          }),
    onSuccess: () => {
      toast.success(devBypass ? "Preview only: nothing was saved." : "Credited.");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const r = report.data;
  const flagged = (r?.closers ?? []).filter(
    (c) => c.reportedCents > 0 && Math.abs(c.gapCents) >= Math.max(500_00, c.reportedCents * 0.1),
  );

  return (
    <section className="space-y-4" aria-label="Rep credit">
      <div>
        <h2 className="text-sm font-semibold">Rep credit</h2>
        <p className="text-xs text-muted-foreground">
          Verified cash is what the ledger shows arrived, credited to the rep who sold it. Approve
          what reps submit, credit payments nobody is credited with, and check each closer's reports
          against it.
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title="Waiting for approval"
          count={submissions.length}
          empty="No payments waiting. Reps submit them from their own page."
        >
          {submissions.map((s) => (
            <SubmissionRow
              key={s.id}
              s={s}
              submitter={roster.byUser(s.submitted_by)?.name ?? "A team member"}
              closer={roster.nameOf(s.closer_member_id)}
              setter={roster.nameOf(s.setter_member_id)}
              busy={decide.isPending}
              onApprove={() => decide.mutate({ id: s.id, decision: "approve" })}
              onReject={(reason) => decide.mutate({ id: s.id, decision: "reject", reason })}
            />
          ))}
        </Panel>

        <Panel
          title="Who sold this?"
          count={r?.unassigned.length ?? 0}
          empty="Every payment in this range is credited to a closer."
        >
          {(r?.unassigned ?? []).map((p) => (
            <UnassignedRow
              key={p.id}
              p={p}
              closers={roster.closers}
              setters={roster.setters}
              busy={credit.isPending}
              onSave={(closer, setter) => credit.mutate({ paymentId: p.id, closer, setter })}
            />
          ))}
        </Panel>
      </div>

      {r?.via && <CreditRoutes via={r.via} />}

      <div className="metric-card overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <div className="text-sm font-medium">Reported vs verified, by closer</div>
            <div className="text-xs text-muted-foreground">
              What each closer put on their call reports for calls in this range, against what
              arrived on their deals.
              {r?.fxIncomplete && " Some reports had no exchange rate and are left out."}
            </div>
          </div>
          {flagged.length > 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-[color:var(--color-warning,#d97706)]">
              <AlertTriangle className="h-3.5 w-3.5" />
              {flagged.length} to check
            </span>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-2xs uppercase tracking-wider text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-4 py-2 text-left font-medium">Closer</th>
                <th className="px-4 py-2 text-right font-medium">Reported</th>
                <th className="px-4 py-2 text-right font-medium">Verified</th>
                <th className="px-4 py-2 text-right font-medium">Difference</th>
              </tr>
            </thead>
            <tbody>
              {(r?.closers ?? []).map((c) => {
                const flag = flagged.includes(c);
                return (
                  <tr key={c.name} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-2">
                      {c.name}
                      {!c.memberId && (
                        <span className="ml-1.5 text-2xs text-muted-foreground">not on roster</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(c.reportedCents)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(c.verifiedCents)}</td>
                    <td
                      className={cn(
                        "px-4 py-2 text-right tabular-nums",
                        flag && "font-medium text-[color:var(--color-warning,#d97706)]",
                      )}
                    >
                      {c.gapCents === 0
                        ? "—"
                        : c.gapCents > 0
                          ? `${money(c.gapCents)} not received`
                          : `${money(-c.gapCents)} more than reported`}
                    </td>
                  </tr>
                );
              })}
              {r && r.closers.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-xs text-muted-foreground">
                    No reported or verified cash in this range.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

const CLOSER_ROUTES = [
  { key: "payment", label: "Named on the payment" },
  { key: "report", label: "Their call report" },
  { key: "calendar", label: "Booked on their calendar" },
  { key: "none", label: "Not found" },
] as const;
const SETTER_ROUTES = [
  { key: "payment", label: "Named on the payment" },
  { key: "report", label: "Closer's call report" },
  { key: "link", label: "Their link or claim" },
  { key: "call", label: "Set the call" },
  { key: "assigned", label: "Assigned the lead" },
  { key: "none", label: "Not found" },
] as const;
const ROUTE_TONES = [
  "bg-primary",
  "bg-primary/85",
  "bg-primary/70",
  "bg-primary/45",
  "bg-primary/25",
  "bg-muted-foreground/25",
];

/** How each verified payment's closer and setter were found — so the numbers
 *  can be trusted, and so gaps show where to fix them. */
function CreditRoutes({ via }: { via: RepCashReport["via"] }) {
  const rows = [
    { title: "Closer", routes: CLOSER_ROUTES, counts: via.closer as Record<string, number> },
    { title: "Setter", routes: SETTER_ROUTES, counts: via.setter as Record<string, number> },
  ];
  const total = Object.values(via.closer).reduce((s, n) => s + n, 0);
  if (!total) return null;
  return (
    <div className="metric-card px-4 py-3">
      <div className="text-sm font-medium">How credit was found</div>
      <p className="text-xs text-muted-foreground">
        For the {total} verified payment{total === 1 ? "" : "s"} in this range. The lead's email
        ties each payment to its application and booking. A closer is found from the calendar only
        when their calendar email is on the Team page.
      </p>
      <div className="mt-3 space-y-3">
        {rows.map((row) => (
          <div key={row.title} className="space-y-1.5">
            <div className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {row.title}
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-muted">
              {row.routes.map((route, i) =>
                row.counts[route.key] ? (
                  <div
                    key={route.key}
                    className={
                      route.key === "none" ? ROUTE_TONES[ROUTE_TONES.length - 1] : ROUTE_TONES[i]
                    }
                    style={{ width: `${(row.counts[route.key] / total) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {row.routes.map((route, i) => (
                <span key={route.key} className="inline-flex items-center gap-1.5">
                  <span
                    className={cn(
                      "h-2 w-2 rounded-full",
                      route.key === "none" ? ROUTE_TONES[ROUTE_TONES.length - 1] : ROUTE_TONES[i],
                    )}
                  />
                  <span className="text-muted-foreground">{route.label}</span>
                  <span className="tabular-nums">{row.counts[route.key] ?? 0}</span>
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Panel({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count: number;
  empty: string;
  children: React.ReactNode;
}) {
  return (
    <div className="metric-card">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="text-sm font-medium">{title}</div>
        {count > 0 && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-2xs tabular-nums">{count}</span>
        )}
      </div>
      <div className="max-h-[420px] divide-y divide-border/60 overflow-y-auto">
        {count === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">{empty}</p>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

function SubmissionRow({
  s,
  submitter,
  closer,
  setter,
  busy,
  onApprove,
  onReject,
}: {
  s: Submission;
  submitter: string;
  closer?: string;
  setter?: string;
  busy: boolean;
  onApprove: () => void;
  onReject: (reason: string) => void;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: s.currency }).format(
    s.amount_cents / 100,
  );
  return (
    <div className="space-y-2 px-4 py-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium">
            {s.clients?.full_name ?? "Client"} · <span className="tabular-nums">{amount}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <ProcessorName processor={s.processor} size={14} /> · {fmtDay(s.collected_on)} · ref{" "}
            <span className="font-mono text-foreground">{s.reference ?? "none"}</span>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            From {submitter}
            {closer && ` · closer ${closer}`}
            {setter && ` · setter ${setter}`}
          </div>
          {s.note && <div className="mt-1 text-xs">“{s.note}”</div>}
        </div>
        {!rejecting && (
          <div className="flex shrink-0 gap-1.5">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRejecting(true)}>
              <X className="h-3.5 w-3.5" />
              Reject
            </Button>
            <Button size="sm" disabled={busy} onClick={onApprove}>
              <Check className="h-3.5 w-3.5" />
              Approve
            </Button>
          </div>
        )}
      </div>
      {rejecting && (
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) onReject(reason.trim());
          }}
        >
          <Input
            autoFocus
            aria-label="Why it's rejected"
            placeholder="Why? e.g. no matching Zelle deposit"
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
          />
          <Button type="button" size="sm" variant="ghost" onClick={() => setRejecting(false)}>
            Cancel
          </Button>
          <Button type="submit" size="sm" variant="destructive" disabled={busy || !reason.trim()}>
            Reject
          </Button>
        </form>
      )}
    </div>
  );
}

function UnassignedRow({
  p,
  closers,
  setters,
  busy,
  onSave,
}: {
  p: {
    id: string;
    amountCents: number;
    collectedAt: string;
    processor: string | null;
    clientName: string | null;
  };
  closers: Parameters<typeof RepSelect>[0]["reps"];
  setters: Parameters<typeof RepSelect>[0]["reps"];
  busy: boolean;
  onSave: (closer: string, setter: string) => void;
}) {
  const money = useMoney();
  const [closer, setCloser] = useState("");
  const [setter, setSetter] = useState("");
  return (
    <div className="space-y-2 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-1.5 text-sm">
        <span className="font-medium tabular-nums">{money(p.amountCents)}</span>
        <span className="text-muted-foreground">
          · {p.clientName ?? "No client linked"} · {fmtDay(p.collectedAt)}
        </span>
        {p.processor && (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            · <ProcessorName processor={p.processor} size={14} />
          </span>
        )}
      </div>
      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        <RepSelect
          id={`wst-closer-${p.id}`}
          label="Closer"
          value={closer}
          onChange={setCloser}
          reps={closers}
        />
        <RepSelect
          id={`wst-setter-${p.id}`}
          label="Setter"
          value={setter}
          onChange={setSetter}
          reps={setters}
        />
        <Button size="sm" disabled={busy || !closer} onClick={() => onSave(closer, setter)}>
          Credit
        </Button>
      </div>
    </div>
  );
}
