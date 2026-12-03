import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearch, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { analyzeDailyWinsFn, submitDailyWinFn } from "@/lib/daily-wins.functions";
import { FeatureOff, useFeatureReady } from "@/hooks/use-server-features";
import {
  getWorkspaceSettingsFn,
  DEFAULT_WORKSPACE_SETTINGS,
} from "@/lib/workspace-settings.functions";
import { mockDailyWinsInsight, withMockDelay } from "@/lib/dev-mock-data";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  Trophy,
  DollarSign,
  Brain,
  Dumbbell,
  Sparkles,
  Link2,
  AlertTriangle,
  Loader2,
  Flame,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CHIP_TONE_CLASSES } from "@/components/ui/badge";

type Win = {
  id: string;
  student_name: string;
  win_date: string;
  yesterday_status: string;
  win_types: string[] | null;
  win_description: string;
  financial_amount_cents: number | null;
  financial_source: string | null;
  proof_url: string | null;
  energy_score: number | null;
  blocker: string | null;
  tomorrow_needle_mover: string | null;
  priority: string;
  source: string;
};

const WIN_TYPE_OPTS = [
  { value: "financial", label: "Financial", icon: DollarSign },
  { value: "mental", label: "Mental", icon: Brain },
  { value: "physical", label: "Physical", icon: Dumbbell },
] as const;

const RANGES = [
  { label: "Today", days: 1 },
  { label: "3d", days: 3 },
  { label: "7d", days: 7 },
  { label: "30d", days: 30 },
  { label: "90d", days: 90 },
];

export function DailyWinsPanel({
  studentName,
  formRole,
}: {
  studentName?: string;
  formRole?: string;
}) {
  const { data: org } = useCurrentOrg();
  const { devBypass, user } = useAuth();
  const orgId = org?.org_id;
  const qc = useQueryClient();
  const getSettings = useServerFn(getWorkspaceSettingsFn);
  const { data: workspaceSettings } = useQuery({
    queryKey: ["workspace-settings", orgId, devBypass],
    enabled: devBypass || !!orgId,
    queryFn: () =>
      devBypass
        ? Promise.resolve(DEFAULT_WORKSPACE_SETTINGS)
        : getSettings({ data: { orgId: orgId! } }),
  });
  const [days, setDays] = useState(7);
  const [insight, setInsight] = useState("");

  const since = useMemo(
    () => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10),
    [days],
  );

  const { data: wins } = useQuery({
    queryKey: ["daily-wins", orgId, days, studentName ?? "all", devBypass],
    enabled: !!orgId,
    queryFn: async () => {
      // Dev bypass never got a real Supabase session — this 400s (no Bearer
      // token) same as every other RLS-gated query. Hand back a small mock
      // roll-up instead, matching the established pattern.
      if (devBypass) {
        const name = studentName ?? "Dev Client";
        const today = new Date();
        return [0, 1, 2].map((i) => {
          const d = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10);
          return {
            id: `dev-win-${i}`,
            student_name: name,
            win_date: d,
            yesterday_status: "done",
            win_types: i === 0 ? ["financial", "mental"] : ["physical"],
            win_description:
              i === 0
                ? "Closed a new client on the follow-up call."
                : "Stayed consistent with the morning routine.",
            financial_amount_cents: i === 0 ? 250000 : null,
            financial_source: i === 0 ? "New client" : null,
            proof_url: null,
            energy_score: 8 - i,
            blocker: null,
            tomorrow_needle_mover: "Follow up with warm leads.",
            priority: "high",
            source: "manual",
          };
        }) as Win[];
      }
      let q = supabase
        .from("daily_wins")
        .select(
          "id, student_name, win_date, yesterday_status, win_types, win_description, financial_amount_cents, financial_source, proof_url, energy_score, blocker, tomorrow_needle_mover, priority, source",
        )
        .eq("org_id", orgId!)
        .gte("win_date", since)
        .order("win_date", { ascending: false });
      if (studentName) q = q.ilike("student_name", studentName);
      const { data, error } = await q.limit(300);
      if (error) throw error;
      return (data ?? []) as Win[];
    },
  });

  const rows = wins ?? [];
  const cash = rows.reduce((s, w) => s + (w.financial_amount_cents ?? 0), 0);
  const financialCount = rows.filter((w) => (w.win_types ?? []).includes("financial")).length;
  const avgEnergy = rows.length
    ? rows.reduce((s, w) => s + (w.energy_score ?? 0), 0) /
      rows.filter((w) => w.energy_score != null).length
    : 0;
  const kept = rows.filter((w) => w.yesterday_status === "done").length;

  // Repeat-blocker detection → save-call trigger.
  const repeatBlockers = useMemo(() => {
    const map = new Map<string, { name: string; blocker: string; count: number }>();
    for (const w of rows) {
      if (!w.blocker?.trim()) continue;
      const key = `${w.student_name.toLowerCase()}|${w.blocker.trim().toLowerCase().slice(0, 40)}`;
      const cur = map.get(key);
      if (cur) cur.count += 1;
      else map.set(key, { name: w.student_name, blocker: w.blocker.trim(), count: 1 });
    }
    return [...map.values()].filter((b) => b.count >= 3).sort((a, b) => b.count - a.count);
  }, [rows]);

  const analyze = useServerFn(analyzeDailyWinsFn);
  const aiReady = useFeatureReady("ai");
  const m = useMutation({
    mutationFn: async () => {
      if (devBypass) return withMockDelay(mockDailyWinsInsight());
      return analyze({ data: { days } });
    },
    onSuccess: (r) => setInsight(r.insight),
    onError: (e: Error) => toast.error(e.message),
  });

  const formLink = orgId
    ? `${typeof window !== "undefined" ? window.location.origin : ""}/daily-win?org=${orgId}`
    : "";
  const configuredFormUrl =
    workspaceSettings?.eod?.userUrls?.[user?.id ?? ""] ||
    workspaceSettings?.eod?.roleUrls?.[formRole ?? ""] ||
    workspaceSettings?.eod?.defaultUrl ||
    "";
  const assignedFormUrl = configuredFormUrl || formLink;
  const isExternalForm = Boolean(configuredFormUrl);
  const [embedForm, setEmbedForm] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-[color:var(--color-warning)]" />
          <span className="text-sm font-semibold">
            The Daily W{" "}
            {studentName && (
              <span className="font-normal text-muted-foreground">· {studentName}</span>
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGES.map((r) => (
            <button
              key={r.days}
              onClick={() => setDays(r.days)}
              className={cn(
                "rounded border px-2 py-1 text-2xs",
                days === r.days
                  ? "border-primary bg-primary/10"
                  : "border-border text-muted-foreground hover:bg-muted/40",
              )}
            >
              {r.label}
            </button>
          ))}
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-2xs"
            onClick={() => {
              navigator.clipboard.writeText(assignedFormUrl);
              toast.success(
                isExternalForm
                  ? "Assigned Typeform link copied."
                  : "Daily W form link copied — send it to your students.",
              );
            }}
          >
            <Link2 className="h-3 w-3 mr-1" />{" "}
            {isExternalForm ? "Copy assigned form" : "Copy form link"}
          </Button>
          <LogWinDialog
            orgId={orgId}
            defaultName={studentName}
            onLogged={() => qc.invalidateQueries({ queryKey: ["daily-wins"] })}
          />
        </div>
      </div>

      <div
        className={cn(
          "rounded-2xl border p-4 shadow-sm",
          isExternalForm
            ? "border-spectrum-mid/35 bg-spectrum-mid/[0.045]"
            : "border-border bg-card",
        )}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-spectrum-mid/15 text-spectrum-mid">
              <Link2 className="h-4 w-4" />
            </div>
            <div>
              <div className="text-3xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                EOD form routing
              </div>
              <div className="mt-1 text-sm font-semibold">
                {isExternalForm ? "Assigned Typeform" : "InsightOS Daily W"}
              </div>
              <div className="mt-0.5 text-2xs text-muted-foreground">
                {isExternalForm
                  ? formRole
                    ? `Resolved for ${formRole.replace(/_/g, " ")} · user overrides role`
                    : "Resolved from workspace assignment"
                  : "Built-in fallback · no external Typeform assigned"}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-2xs"
              onClick={() => setEmbedForm((v) => !v)}
            >
              {embedForm ? "Hide form" : "Open form here"}
            </Button>
            <Button asChild size="sm" className="h-8 text-2xs">
              <a href={assignedFormUrl} target="_blank" rel="noopener noreferrer">
                Open form <Link2 className="ml-1 h-3 w-3" />
              </a>
            </Button>
          </div>
        </div>
        {embedForm && isExternalForm && (
          <div className="mt-4 overflow-hidden rounded-xl border border-border bg-background">
            <iframe
              title="Assigned EOD Typeform"
              src={assignedFormUrl}
              className="h-[620px] w-full"
              loading="lazy"
            />
          </div>
        )}
        {embedForm && !isExternalForm && (
          <div className="mt-4 rounded-xl border border-border bg-background/50 p-4 text-xs text-muted-foreground">
            The built-in InsightOS form is available from the{" "}
            <a className="text-foreground underline" href={assignedFormUrl}>
              Open form
            </a>{" "}
            link. It remains the fallback until an HTTPS Typeform is assigned in Settings.
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
        <Mini label="Logs" value={rows.length} />
        <Mini label="Financial wins" value={financialCount} tone="success" />
        <Mini
          label="Cash logged"
          value={`$${Math.round(cash / 100).toLocaleString()}`}
          tone="success"
        />
        <Mini
          label="Commitments kept"
          value={rows.length ? `${Math.round((kept / rows.length) * 100)}%` : "—"}
        />
        <Mini
          label="Avg energy"
          value={avgEnergy ? avgEnergy.toFixed(1) : "—"}
          tone={avgEnergy && avgEnergy < 5 ? "danger" : "default"}
        />
      </div>

      {repeatBlockers.length > 0 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-destructive">
            <AlertTriangle className="h-3.5 w-3.5" /> Save-call triggers · same blocker 3+ days
          </div>
          {repeatBlockers.map((b, i) => (
            <div key={i} className="text-xs">
              <span className="font-medium">{b.name}</span> — {b.blocker}{" "}
              <span className="font-sans tabular-nums text-destructive">×{b.count}</span>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-md border border-border p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5" /> AI coach read · last {days}d
          </div>
          {aiReady ? (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-2xs"
              disabled={m.isPending}
              onClick={() => m.mutate()}
            >
              {m.isPending ? (
                <>
                  <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                  Reading…
                </>
              ) : (
                "Analyze wins"
              )}
            </Button>
          ) : (
            <FeatureOff feature="ai" />
          )}
        </div>
        {insight ? (
          <div className="text-xs leading-relaxed whitespace-pre-wrap">{insight}</div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Surfaces what to double down on, the bottlenecks holding students back, and who needs a
            save call.
          </p>
        )}
      </div>

      <div className="space-y-2">
        {rows.map((w) => (
          <WinRow key={w.id} w={w} />
        ))}
        {rows.length === 0 && (
          <div className="py-8 text-center text-xs text-muted-foreground italic">
            No daily wins in this window. Share the form link — it's non-negotiable.
          </div>
        )}
      </div>
    </div>
  );
}

function WinRow({ w }: { w: Win }) {
  const financial = (w.win_types ?? []).includes("financial");
  const [proof, setProof] = useState<string | null>(null);
  useEffect(() => {
    if (!w.proof_url) return;
    let live = true;
    supabase.storage
      .from("win-proof")
      .createSignedUrl(w.proof_url, 3600)
      .then(({ data }) => {
        if (live && data?.signedUrl) setProof(data.signedUrl);
      });
    return () => {
      live = false;
    };
  }, [w.proof_url]);

  return (
    <div
      className={cn(
        "rounded-md border p-3 space-y-1.5 text-xs",
        financial
          ? "border-[color:var(--color-success)]/45 bg-[color:var(--color-success)]/5"
          : "border-border bg-card",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{w.student_name}</span>
        <span className="font-sans tabular-nums text-3xs text-muted-foreground">{w.win_date}</span>
        <span
          className={cn(
            "rounded px-1.5 py-0.5 text-3xs uppercase tracking-wider",
            w.source === "typeform" ? CHIP_TONE_CLASSES.info : CHIP_TONE_CLASSES.default,
          )}
        >
          source: {w.source}
        </span>
        {financial && (
          <span className="inline-flex items-center gap-1 rounded bg-[color:var(--color-success)]/15 px-1.5 py-0.5 text-3xs font-semibold uppercase tracking-wider text-[color:var(--color-success)]">
            <Flame className="h-3 w-3" /> High priority
          </span>
        )}
        {(w.win_types ?? []).map((t) => (
          <span
            key={t}
            className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-3xs uppercase tracking-wider text-muted-foreground"
          >
            {t === "financial" ? (
              <DollarSign className="h-3 w-3" />
            ) : t === "mental" ? (
              <Brain className="h-3 w-3" />
            ) : (
              <Dumbbell className="h-3 w-3" />
            )}
            {t}
          </span>
        ))}
        <span className="ml-auto font-sans tabular-nums text-3xs text-muted-foreground">
          energy {w.energy_score ?? "—"}/10 · {w.yesterday_status}
        </span>
      </div>
      <div className="whitespace-pre-wrap">{w.win_description}</div>
      {financial && w.financial_amount_cents != null && (
        <div className="font-sans tabular-nums text-[color:var(--color-success)]">
          ${Math.round(w.financial_amount_cents / 100).toLocaleString()}{" "}
          {w.financial_source && `— ${w.financial_source}`}
        </div>
      )}
      {proof && (
        <img
          src={proof}
          alt="Win proof"
          loading="lazy"
          className="max-h-48 w-full rounded border border-border object-cover"
        />
      )}
      {w.blocker && (
        <div className="text-muted-foreground">
          <span className="uppercase tracking-wider text-3xs text-destructive">Blocker</span> —{" "}
          {w.blocker}
        </div>
      )}
      {w.tomorrow_needle_mover && (
        <div className="text-muted-foreground">
          <span className="uppercase tracking-wider text-3xs">Tomorrow</span> —{" "}
          {w.tomorrow_needle_mover}
        </div>
      )}
    </div>
  );
}

/**
 * The one manual win-logging surface — mirrors every field on the public Typeform-style
 * /daily-win form so manual and Typeform submissions carry identical data, distinguished
 * only by `source`. Always shows the full field set, even before any entries exist.
 */
function LogWinDialog({
  orgId,
  defaultName,
  onLogged,
}: {
  orgId: string | undefined;
  defaultName?: string;
  onLogged: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Command palette's "Log Win" quick action lands here with ?action=log-win.
  const actionSearch = useSearch({ strict: false }) as { action?: string };
  const paletteNav = useNavigate();
  useEffect(() => {
    if (actionSearch.action === "log-win") {
      setOpen(true);
      paletteNav({ search: {} as never, replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionSearch.action]);
  const submit = useServerFn(submitDailyWinFn);
  const { devBypass } = useAuth();

  const [name, setName] = useState(defaultName ?? "");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [kept, setKept] = useState<"done" | "partial" | "no">("done");
  const [workDone, setWorkDone] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState("");
  const [energy, setEnergy] = useState(7);
  const [blocker, setBlocker] = useState("");
  const [tomorrow, setTomorrow] = useState("");
  const financial = types.includes("financial");

  const m = useMutation({
    mutationFn: async () => {
      if (!orgId) throw new Error("No workspace");
      if (devBypass)
        return withMockDelay({
          id: "mock",
          matched_client: null,
          priority: financial ? "high" : "normal",
        });
      return submit({
        data: {
          org_id: orgId,
          student_name: name.trim(),
          win_date: date,
          yesterday_status: kept,
          work_done: workDone || null,
          win_types: types as never,
          win_description: description.trim(),
          financial_amount_cents:
            financial && amount
              ? Math.round(parseFloat(amount.replace(/[^\d.]/g, "")) * 100)
              : null,
          financial_source: financial ? source || null : null,
          energy_score: energy,
          blocker: blocker || null,
          tomorrow_needle_mover: tomorrow || null,
          source: "manual",
        },
      });
    },
    onSuccess: () => {
      toast.success("Win logged");
      onLogged();
      setOpen(false);
      setWorkDone("");
      setTypes([]);
      setDescription("");
      setAmount("");
      setSource("");
      setBlocker("");
      setTomorrow("");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const valid =
    !!orgId && name.trim().length > 1 && types.length > 0 && description.trim().length > 2;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="h-7 text-2xs">
          <Plus className="h-3 w-3 mr-1" /> Log win
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Log a Daily W</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Field label="Student name">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Date">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <Field label="Did they do yesterday's needle-mover?">
            <div className="flex gap-2">
              {(["done", "partial", "no"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setKept(s)}
                  className={cn(
                    "rounded-md border px-3 py-1.5 text-xs capitalize",
                    kept === s ? "border-primary bg-primary/10" : "border-border hover:bg-muted/40",
                  )}
                >
                  {s}
                </button>
              ))}
            </div>
          </Field>
          <Field label="What did they get done today?">
            <Textarea rows={2} value={workDone} onChange={(e) => setWorkDone(e.target.value)} />
          </Field>
          <Field label="Win type (select all that apply)">
            <div className="flex flex-wrap gap-2">
              {WIN_TYPE_OPTS.map((t) => {
                const active = types.includes(t.value);
                const Icon = t.icon;
                return (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() =>
                      setTypes((prev) =>
                        active ? prev.filter((x) => x !== t.value) : [...prev, t.value],
                      )
                    }
                    className={cn(
                      "flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs",
                      active ? "border-primary bg-primary/10" : "border-border hover:bg-muted/40",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Win description">
            <Textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          {financial && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Amount ($)">
                <Input
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal"
                  placeholder="1500"
                />
              </Field>
              <Field label="From what?">
                <Input
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="Closed a client…"
                />
              </Field>
            </div>
          )}
          <Field label={`Energy — ${energy}/10`}>
            <input
              type="range"
              min={1}
              max={10}
              value={energy}
              onChange={(e) => setEnergy(Number(e.target.value))}
              className="w-full accent-[color:var(--color-success)]"
            />
          </Field>
          <Field label="Biggest blocker">
            <Textarea rows={2} value={blocker} onChange={(e) => setBlocker(e.target.value)} />
          </Field>
          <Field label="Tomorrow's #1 needle-mover">
            <Input value={tomorrow} onChange={(e) => setTomorrow(e.target.value)} />
          </Field>
          <Button className="w-full" disabled={!valid || m.isPending} onClick={() => m.mutate()}>
            {m.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                Saving…
              </>
            ) : (
              "Save win"
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-2xs text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

function Mini({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string | number;
  tone?: "default" | "success" | "danger";
}) {
  return (
    <div className="rounded-md border border-border bg-card p-2.5">
      <div className="text-3xs uppercase tracking-wider text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-0.5 font-sans text-lg font-semibold tabular-nums",
          tone === "success" && "text-[color:var(--color-success)]",
          tone === "danger" && "text-destructive",
        )}
      >
        {value}
      </div>
    </div>
  );
}
