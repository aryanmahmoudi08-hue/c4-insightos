import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, Loader2, Pause, Play, Plus, Send, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { TopBar } from "@/components/app-sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import { cn } from "@/lib/utils";
import { getCommsSetupFn } from "@/lib/comms/comms-admin.functions";
import {
  changeBlastStatusFn,
  createBlastFn,
  previewBlastAudienceFn,
} from "@/lib/comms/sms-blasts.functions";
import { LEAD_STATUSES, LEAD_STATUS_LABELS, type Audience } from "@/lib/comms/sms-audience";
import { OPT_OUT_FOOTER, preReplyIssues, renderSmsBody } from "@/lib/comms/sms-rules";

export const Route = createFileRoute("/_authenticated/sms-blasts")({
  head: () => ({ meta: [{ title: "SMS Blasts | AscendOS" }] }),
  component: SmsBlasts,
});

// sms_* and crm_* tables are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb = supabase as any;

type Blast = {
  id: string;
  name: string;
  body: string;
  status: "draft" | "sending" | "paused" | "completed" | "canceled";
  include_opt_out_footer: boolean;
  created_at: string;
  start_at: string | null;
  completed_at: string | null;
};
type RecipientRow = {
  blast_id: string;
  status: string;
  full_name: string | null;
  phone: string;
  skip_reason: string | null;
  error: string | null;
};

const STATUS_STYLE: Record<Blast["status"], string> = {
  draft: "bg-muted text-muted-foreground",
  sending: "bg-[color:var(--color-accent)]/15 text-foreground",
  paused: "bg-[color:var(--color-warning)]/15 text-foreground",
  completed: "bg-[color:var(--color-success)]/15 text-foreground",
  canceled: "bg-muted text-muted-foreground line-through",
};

function SmsBlasts() {
  const { data: org } = useCurrentOrg();
  const { devBypass } = useAuth();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const { canManage } = useRole();
  const qc = useQueryClient();
  const getSetup = useServerFn(getCommsSetupFn);
  const change = useServerFn(changeBlastStatusFn);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const { data: setup } = useQuery({
    queryKey: ["comms-setup", orgId],
    enabled: !!orgId && !devBypass,
    queryFn: () => getSetup({ data: { orgId: orgId! } }),
  });
  const sendblueReady =
    !!setup &&
    !setup.sendblue.missingEnv.length &&
    setup.lines.some((l) => l.provider === "sendblue");

  const { data: blasts = [] } = useQuery({
    queryKey: ["sms-blasts", orgId],
    enabled: !!orgId && !devBypass,
    refetchInterval: 30_000,
    queryFn: async (): Promise<Blast[]> => {
      const { data, error } = await sb
        .from("sms_blasts")
        .select(
          "id, name, body, status, include_opt_out_footer, created_at, start_at, completed_at",
        )
        .eq("org_id", orgId)
        .order("created_at", { ascending: false })
        .limit(25);
      if (error) throw error;
      return data ?? [];
    },
  });
  const blastIds = blasts.map((b) => b.id);
  const { data: recipients = [] } = useQuery({
    queryKey: ["sms-blast-recipients", orgId, blastIds.join(",")],
    enabled: !!orgId && blastIds.length > 0,
    refetchInterval: 30_000,
    queryFn: async (): Promise<RecipientRow[]> => {
      const out: RecipientRow[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        const { data, error } = await sb
          .from("sms_blast_recipients")
          .select("blast_id, status, full_name, phone, skip_reason, error")
          .in("blast_id", blastIds)
          .range(from, from + 999);
        if (error) throw error;
        out.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      return out;
    },
  });

  const counts = useMemo(() => {
    const m = new Map<string, Record<string, number>>();
    for (const r of recipients) {
      const c = m.get(r.blast_id) ?? {};
      c[r.status] = (c[r.status] ?? 0) + 1;
      m.set(r.blast_id, c);
    }
    return m;
  }, [recipients]);

  const act = useMutation({
    mutationFn: (v: { blastId: string; action: "start" | "pause" | "cancel" }) =>
      change({ data: { orgId: orgId!, ...v } }),
    onSuccess: (_d, v) => {
      toast.success(
        v.action === "start" ? "Sending" : v.action === "pause" ? "Paused" : "Blast canceled",
      );
      qc.invalidateQueries({ queryKey: ["sms-blasts"] });
      qc.invalidateQueries({ queryKey: ["sms-blast-recipients"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  return (
    <>
      <TopBar
        title="SMS Blasts"
        subtitle="Text a filtered list of leads or clients through Sendblue, paced to stay inside your line's limits."
      />
      <div className="space-y-5 p-4 md:p-6">
        {setup && !sendblueReady && (
          <div className="flex items-start gap-3 rounded-xl border border-[color:var(--color-warning)]/40 bg-[color:var(--color-warning)]/[0.06] p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--color-warning)]" />
            <div>
              <div className="font-medium">Sendblue isn't connected yet.</div>
              <div className="text-muted-foreground">
                {setup.sendblue.missingEnv.length
                  ? `Missing server settings: ${setup.sendblue.missingEnv.join(", ")}. `
                  : "Add your Sendblue line number. "}
                Set it up on{" "}
                <Link to="/integrations" className="underline">
                  Integrations
                </Link>
                .
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="max-w-2xl text-xs text-muted-foreground">
            Blasts send only during your allowed hours and drip out under the per-line caps set in
            Settings, so a big list takes days, not minutes. Anyone who replies STOP is never texted
            again.
          </p>
          {canManage && (
            <Button size="sm" onClick={() => setOpen(true)} disabled={!sendblueReady}>
              <Plus className="h-4 w-4" />
              <span className="ml-1.5">New blast</span>
            </Button>
          )}
        </div>

        {blasts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
            No blasts yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-2xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="p-3 text-left">Blast</th>
                  <th className="p-3 text-left">Status</th>
                  <th className="p-3 text-right">Queued</th>
                  <th className="p-3 text-right">Sent</th>
                  <th className="p-3 text-right">Delivered</th>
                  <th className="p-3 text-right">Failed</th>
                  <th className="p-3 text-right">Skipped</th>
                  <th className="p-3 text-right" />
                </tr>
              </thead>
              <tbody>
                {blasts.map((b) => {
                  const c = counts.get(b.id) ?? {};
                  return (
                    <BlastRow
                      key={b.id}
                      blast={b}
                      c={c}
                      canManage={canManage}
                      busy={act.isPending}
                      expanded={expanded === b.id}
                      onToggle={() => setExpanded((e) => (e === b.id ? null : b.id))}
                      onAction={(action) => act.mutate({ blastId: b.id, action })}
                      recipients={
                        expanded === b.id ? recipients.filter((r) => r.blast_id === b.id) : []
                      }
                    />
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {orgId && (
        <NewBlastSheet
          open={open}
          onOpenChange={setOpen}
          orgId={orgId}
          onCreated={() => {
            qc.invalidateQueries({ queryKey: ["sms-blasts"] });
            qc.invalidateQueries({ queryKey: ["sms-blast-recipients"] });
          }}
        />
      )}
    </>
  );
}

function BlastRow({
  blast: b,
  c,
  canManage,
  busy,
  expanded,
  onToggle,
  onAction,
  recipients,
}: {
  blast: Blast;
  c: Record<string, number>;
  canManage: boolean;
  busy: boolean;
  expanded: boolean;
  onToggle: () => void;
  onAction: (a: "start" | "pause" | "cancel") => void;
  recipients: RecipientRow[];
}) {
  const n = (k: string) => c[k] ?? 0;
  return (
    <>
      <tr className="border-t border-border/70 hover:bg-muted/20">
        <td className="p-3">
          <button type="button" className="text-left" onClick={onToggle} aria-expanded={expanded}>
            <div className="font-medium">{b.name}</div>
            <div className="line-clamp-1 max-w-md text-xs text-muted-foreground">{b.body}</div>
          </button>
        </td>
        <td className="p-3">
          <span className={cn("rounded px-1.5 py-0.5 text-3xs uppercase", STATUS_STYLE[b.status])}>
            {b.status}
          </span>
        </td>
        <td className="p-3 text-right tabular-nums">{n("queued") + n("sending")}</td>
        <td className="p-3 text-right tabular-nums">{n("sent")}</td>
        <td className="p-3 text-right tabular-nums">{n("delivered")}</td>
        <td className="p-3 text-right tabular-nums">{n("failed")}</td>
        <td className="p-3 text-right tabular-nums">{n("skipped")}</td>
        <td className="space-x-1 whitespace-nowrap p-3 text-right">
          {canManage && (b.status === "draft" || b.status === "paused") && (
            <Button size="sm" disabled={busy} onClick={() => onAction("start")}>
              <Play className="h-3.5 w-3.5" />
              <span className="ml-1">{b.status === "draft" ? "Start" : "Resume"}</span>
            </Button>
          )}
          {canManage && b.status === "sending" && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => onAction("pause")}>
              <Pause className="h-3.5 w-3.5" />
              <span className="ml-1">Pause</span>
            </Button>
          )}
          {canManage && ["draft", "sending", "paused"].includes(b.status) && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label="Cancel blast"
              onClick={() => {
                if (confirm(`Cancel "${b.name}"? Anyone not texted yet won't be.`))
                  onAction("cancel");
              }}
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          )}
        </td>
      </tr>
      {expanded && (
        <tr className="border-t border-border/40 bg-muted/10">
          <td colSpan={8} className="p-3">
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs">
                <tbody>
                  {recipients.slice(0, 500).map((r) => (
                    <tr key={r.phone} className="border-b border-border/30">
                      <td className="py-1 pr-3">{r.full_name ?? "—"}</td>
                      <td className="py-1 pr-3 tabular-nums text-muted-foreground">{r.phone}</td>
                      <td className="py-1 pr-3">{r.status}</td>
                      <td className="py-1 text-muted-foreground">
                        {r.skip_reason ?? r.error ?? ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {recipients.length > 500 && (
                <p className="mt-2 text-2xs text-muted-foreground">
                  Showing 500 of {recipients.length}.
                </p>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-2xs transition-colors",
        on
          ? "border-[color:var(--color-accent)] bg-[color:var(--color-accent)]/15 text-foreground"
          : "border-border text-muted-foreground hover:bg-muted/50",
      )}
    >
      {children}
    </button>
  );
}

const toggle = (list: string[] | undefined, v: string) =>
  list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v];

function NewBlastSheet({
  open,
  onOpenChange,
  orgId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  orgId: string;
  onCreated: () => void;
}) {
  const preview = useServerFn(previewBlastAudienceFn);
  const create = useServerFn(createBlastFn);
  const change = useServerFn(changeBlastStatusFn);
  const [name, setName] = useState("");
  const [body, setBody] = useState("Hey {first_name}, ");
  const [footer, setFooter] = useState(true);
  const [audience, setAudience] = useState<Audience>({});
  const [debounced, setDebounced] = useState<Audience>({});

  useEffect(() => {
    const t = setTimeout(() => setDebounced(audience), 400);
    return () => clearTimeout(t);
  }, [audience]);

  const { data: stages = [] } = useQuery({
    queryKey: ["blast-stages", orgId],
    enabled: open,
    queryFn: async () => {
      const [{ data: rows }, { data: pipes }] = await Promise.all([
        sb
          .from("crm_pipeline_stages")
          .select("id, name, position, pipeline_id")
          .eq("org_id", orgId)
          .eq("is_archived", false)
          .order("position"),
        sb.from("crm_pipelines").select("id, name").eq("org_id", orgId),
      ]);
      const pipeName = new Map(
        ((pipes ?? []) as Array<{ id: string; name: string }>).map((p) => [p.id, p.name]),
      );
      return ((rows ?? []) as Array<{ id: string; name: string; pipeline_id: string }>).map(
        (r) => ({
          id: r.id,
          name: r.name,
          crm_pipelines: pipeName.has(r.pipeline_id)
            ? { name: pipeName.get(r.pipeline_id)! }
            : null,
        }),
      );
    },
  });
  const { data: sources = [] } = useQuery({
    queryKey: ["blast-sources", orgId],
    enabled: open,
    queryFn: async () => {
      const { data } = await sb
        .from("leads")
        .select("source_platform")
        .eq("org_id", orgId)
        .not("source_platform", "is", null)
        .order("created_at", { ascending: false })
        .limit(2000);
      const set = new Set<string>();
      for (const r of (data ?? []) as Array<{ source_platform: string }>)
        set.add(r.source_platform);
      return [...set].sort();
    },
  });
  const { data: clientFacets = { statuses: [], offers: [] } } = useQuery({
    queryKey: ["blast-client-facets", orgId],
    enabled: open && audience.kind === "clients",
    queryFn: async () => {
      const { data } = await sb
        .from("clients")
        .select("status, offer_name")
        .eq("org_id", orgId)
        .limit(5000);
      const statuses = new Set<string>();
      const offers = new Set<string>();
      for (const r of (data ?? []) as Array<{ status: string | null; offer_name: string | null }>) {
        if (r.status) statuses.add(r.status);
        if (r.offer_name) offers.add(r.offer_name);
      }
      return { statuses: [...statuses].sort(), offers: [...offers].sort() };
    },
  });
  const who = audience.kind === "clients" ? "clients" : "leads";
  const { data: pv, isFetching: previewing } = useQuery({
    queryKey: ["blast-preview", orgId, JSON.stringify(debounced)],
    enabled: open,
    queryFn: () => preview({ data: { orgId, audience: debounced } }),
  });

  const issues = preReplyIssues(body, footer);
  const sample = renderSmsBody(body, { full_name: "Jordan Ellis" }, footer);

  const save = useMutation({
    mutationFn: async (start: boolean) => {
      const res = await create({ data: { orgId, name, body, footer, audience } });
      if (start) await change({ data: { orgId, blastId: res.blastId, action: "start" } });
      return { ...res, start };
    },
    onSuccess: (r) => {
      toast.success(
        r.start ? `Sending to ${r.queued} people` : `Saved — ${r.queued} people queued`,
      );
      onCreated();
      onOpenChange(false);
      setName("");
      setBody("Hey {first_name}, ");
      setAudience({});
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Could not create the blast"),
  });

  const ready = name.trim() && !issues.length && (pv?.sendable ?? 0) > 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>New SMS blast</SheetTitle>
        </SheetHeader>
        <div className="mt-4 space-y-5">
          <div className="space-y-1.5">
            <Label>Name</Label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ghosted leads — Dec check-in"
            />
          </div>

          <div className="space-y-1.5">
            <Label>Message</Label>
            <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} />
            <div className="flex items-center justify-between text-2xs text-muted-foreground">
              <span>
                <code>{"{first_name}"}</code> fills in each person's first name.
              </span>
              <span className="tabular-nums">{sample.length} / 300</span>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={footer} onCheckedChange={(v) => setFooter(v === true)} />
              Add “{OPT_OUT_FOOTER}”
            </label>
            {issues.length > 0 && (
              <ul className="space-y-1 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
                {issues.map((i) => (
                  <li key={i.code}>{i.message}</li>
                ))}
              </ul>
            )}
            <div className="rounded-lg bg-muted/40 p-3 text-xs whitespace-pre-wrap">{sample}</div>
          </div>

          <div className="space-y-3">
            <Label>Who gets it</Label>
            <div className="flex gap-1.5" role="radiogroup" aria-label="Send to">
              {(
                [
                  ["leads", "Leads"],
                  ["clients", "Clients"],
                ] as const
              ).map(([k, label]) => (
                <Chip
                  key={k}
                  on={(audience.kind ?? "leads") === k}
                  onClick={() => setAudience(k === "clients" ? { kind: "clients" } : {})}
                >
                  {label}
                </Chip>
              ))}
            </div>
            {audience.kind === "clients" ? (
              <>
                {clientFacets.statuses.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-2xs text-muted-foreground">Client status (any)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {clientFacets.statuses.map((st) => (
                        <Chip
                          key={st}
                          on={!!audience.clientStatuses?.includes(st)}
                          onClick={() =>
                            setAudience((a) => ({
                              ...a,
                              clientStatuses: toggle(a.clientStatuses, st),
                            }))
                          }
                        >
                          {st.charAt(0).toUpperCase() + st.slice(1).replace(/_/g, " ")}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
                {clientFacets.offers.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-2xs text-muted-foreground">Offer (any)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {clientFacets.offers.map((o) => (
                        <Chip
                          key={o}
                          on={!!audience.offers?.includes(o)}
                          onClick={() =>
                            setAudience((a) => ({ ...a, offers: toggle(a.offers, o) }))
                          }
                        >
                          {o}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
                <p className="text-2xs text-muted-foreground">
                  Uses the client's number, or their lead's when the client has none. Replies land
                  in the lead's Inbox thread.
                </p>
              </>
            ) : (
              <>
                <div className="space-y-1">
                  <div className="text-2xs text-muted-foreground">Segment</div>
                  <div className="flex flex-wrap gap-1.5">
                    <Chip
                      on={!!audience.appliedNotBooked}
                      onClick={() =>
                        setAudience((a) => ({
                          ...a,
                          appliedNotBooked: !a.appliedNotBooked || undefined,
                        }))
                      }
                    >
                      Applied, not booked
                    </Chip>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-2xs text-muted-foreground">Lead status (any)</div>
                  <div className="flex flex-wrap gap-1.5">
                    {LEAD_STATUSES.map((s) => (
                      <Chip
                        key={s}
                        on={!!audience.statuses?.includes(s)}
                        onClick={() =>
                          setAudience((a) => ({ ...a, statuses: toggle(a.statuses, s) }))
                        }
                      >
                        {LEAD_STATUS_LABELS[s]}
                      </Chip>
                    ))}
                  </div>
                </div>
                {stages.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-2xs text-muted-foreground">CRM stage (any)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {stages.map((s) => (
                        <Chip
                          key={s.id}
                          on={!!audience.crmStageIds?.includes(s.id)}
                          onClick={() =>
                            setAudience((a) => ({ ...a, crmStageIds: toggle(a.crmStageIds, s.id) }))
                          }
                        >
                          {s.crm_pipelines?.name ? `${s.crm_pipelines.name} → ` : ""}
                          {s.name}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
                {sources.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-2xs text-muted-foreground">Source (any)</div>
                    <div className="flex flex-wrap gap-1.5">
                      {sources.map((s) => (
                        <Chip
                          key={s}
                          on={!!audience.sources?.includes(s)}
                          onClick={() =>
                            setAudience((a) => ({ ...a, sources: toggle(a.sources, s) }))
                          }
                        >
                          {s}
                        </Chip>
                      ))}
                    </div>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="text-2xs text-muted-foreground">Became a lead from</div>
                    <Input
                      type="date"
                      value={audience.createdFrom ?? ""}
                      onChange={(e) =>
                        setAudience((a) => ({ ...a, createdFrom: e.target.value || null }))
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="text-2xs text-muted-foreground">to</div>
                    <Input
                      type="date"
                      value={audience.createdTo ?? ""}
                      onChange={(e) =>
                        setAudience((a) => ({ ...a, createdTo: e.target.value || null }))
                      }
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="rounded-xl border border-border p-4 text-sm">
            {previewing || !pv ? (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Counting {who}…
              </div>
            ) : (
              <div className="space-y-1.5">
                <div>
                  <span className="text-lg font-semibold tabular-nums">{pv.sendable}</span>{" "}
                  <span className="text-muted-foreground">
                    of {pv.matched} matching {who} will get it
                  </span>
                </div>
                {pv.matched > pv.sendable && (
                  <div className="text-xs text-muted-foreground">
                    Left out: {pv.skipped.noPhone} no phone · {pv.skipped.invalid} invalid number ·{" "}
                    {pv.skipped.optedOut} opted out · {pv.skipped.duplicate} duplicate number
                  </div>
                )}
                {pv.sample.length > 0 && (
                  <div className="text-xs text-muted-foreground">e.g. {pv.sample.join(", ")}</div>
                )}
                {pv.sendable > 0 && (
                  <div className="text-xs">
                    At {pv.perDay} a day this takes about{" "}
                    <span className="font-medium">
                      {pv.estimatedDays} sending day{pv.estimatedDays === 1 ? "" : "s"}
                    </span>
                    .
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pb-6">
            <Button
              variant="outline"
              disabled={!ready || save.isPending}
              onClick={() => save.mutate(false)}
            >
              Save as draft
            </Button>
            <Button disabled={!ready || save.isPending} onClick={() => save.mutate(true)}>
              {save.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              <span className="ml-1.5">Start sending</span>
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
