import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useRole } from "@/hooks/use-role";
import { useDevPreviewRole } from "@/hooks/use-dev-preview-role";
import { TopBar } from "@/components/app-sidebar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Badge, CHIP_TONE_CLASSES } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CalendarDays,
  Clock,
  Copy,
  CalendarPlus,
  Check,
  FileText,
  Repeat,
  Mic2,
  Target,
  Lightbulb,
  Layers,
  ShieldCheck,
  Plus,
  Pencil,
} from "lucide-react";
import { toast } from "sonner";
import { BentoGrid, BentoCell } from "@/components/bento-grid";
import {
  SPECTRUM_VAR,
  SPECTRUM_TEXT_CLASS,
  SPECTRUM_CHIP_CLASS,
  type SpectrumPosition,
} from "@/lib/spectrum";
import { contentPipelineFn, updateContentPipelineStatusFn } from "@/lib/content-pipeline.functions";
import { dispatchContentReady } from "@/lib/dispatch.functions";
import { mockContentPipeline } from "@/lib/dev-mock-data";
import { ContentIdeaDialog, type IdeaDraft } from "@/components/content-idea-dialog";
import { contentTypeLabel, type FunnelStage, type ScriptMode } from "@/lib/content-ideas";

type Sched = {
  id: string;
  title: string | null;
  platform: string;
  hook: string | null;
  body: string | null;
  cta: string | null;
  funnel_stage: string | null;
  angle: string | null;
  topic: string | null;
  pipeline_status: string;
  scheduled_date: string | null;
  scheduled_time: string | null;
  post_format: string | null;
  repurpose_plan: string | null;
  voice_notes: string | null;
  why_it_works: string | null;
  posting_instructions: string | null;
  /** Short id used as utm_content on this piece's links. */
  tracking_id?: string | null;
  content_type?: string | null;
  script_mode?: string | null;
};

/** A piece as the idea form edits it. */
function ideaDraftOf(p: {
  id: string;
  title: string | null;
  platform: string;
  hook: string | null;
  body: string | null;
  cta: string | null;
  funnel_stage: string | null;
  scheduled_date: string | null;
  content_type?: string | null;
  script_mode?: string | null;
}): IdeaDraft {
  const stage = (p.funnel_stage ?? "").toUpperCase();
  return {
    id: p.id,
    title: p.title ?? "",
    platform: p.platform,
    hook: p.hook ?? "",
    body: p.body ?? "",
    cta: p.cta ?? "",
    scheduled_date: p.scheduled_date ?? "",
    funnel_stage: (["TOF", "MOF", "BOF"].includes(stage) ? stage : "TOF") as FunnelStage,
    content_type: p.content_type ?? "",
    script_mode: (p.script_mode === "full_script"
      ? "full_script"
      : p.body?.trim() && !p.script_mode
        ? "full_script"
        : "hook_notes") as ScriptMode,
  };
}

// Identity colors (content-format, categorical) — deliberately lower saturation
// than the spectrum data-language and hue-clear of its 230-350 arc, so a format
// badge never reads as funnel-position data. See avatar-initials.tsx for the
// same rule applied to per-person colors.
const FMT_TONE: Record<string, string> = {
  short_form:
    "bg-[oklch(0.7_0.09_40/15%)] text-[oklch(0.76_0.09_40)] border-[oklch(0.7_0.09_40/30%)]",
  long_form:
    "bg-[oklch(0.7_0.09_76/15%)] text-[oklch(0.76_0.09_76)] border-[oklch(0.7_0.09_76/30%)]",
  long_to_short:
    "bg-[oklch(0.7_0.09_112/15%)] text-[oklch(0.76_0.09_112)] border-[oklch(0.7_0.09_112/30%)]",
  story:
    "bg-[oklch(0.7_0.09_148/15%)] text-[oklch(0.76_0.09_148)] border-[oklch(0.7_0.09_148/30%)]",
  carousel:
    "bg-[oklch(0.7_0.09_184/15%)] text-[oklch(0.76_0.09_184)] border-[oklch(0.7_0.09_184/30%)]",
  email:
    "bg-[oklch(0.7_0.09_215/15%)] text-[oklch(0.76_0.09_215)] border-[oklch(0.7_0.09_215/30%)]",
};
export const FORMAT_LABEL: Record<string, string> = {
  short_form: "Short-form",
  long_form: "Long-form",
  long_to_short: "Long-form → clips",
  story: "Story sequence",
  carousel: "Carousel",
  email: "Email / SMS",
};

// Content Pipeline (Draft -> Posted) — moved here from Content Command
// Center (see content-pipeline.functions.ts for the real Admin/Growth
// Operator-only enforcement). Same 5 stages, same underlying
// content_pieces.pipeline_status column — no parallel pipeline data model.
const PIPELINE: { key: string; label: string; tone: string }[] = [
  { key: "draft", label: "Draft", tone: CHIP_TONE_CLASSES.default },
  { key: "in_review", label: "In Review", tone: CHIP_TONE_CLASSES.warning },
  { key: "approved", label: "Approved", tone: CHIP_TONE_CLASSES.info },
  { key: "ready_to_post", label: "Ready to Post", tone: CHIP_TONE_CLASSES.success },
  { key: "posted", label: "Posted", tone: CHIP_TONE_CLASSES.default },
];

const PIPELINE_FUNNEL_SPECTRUM: Record<string, SpectrumPosition> = {
  TOF: "cold",
  MOF: "mid",
  BOF: "hot",
};
const pipelineFunnelChip = (stage: string | null) =>
  stage && PIPELINE_FUNNEL_SPECTRUM[stage]
    ? SPECTRUM_CHIP_CLASS[PIPELINE_FUNNEL_SPECTRUM[stage]]
    : CHIP_TONE_CLASSES.default;

type PipelinePiece = {
  id: string;
  title: string | null;
  platform: string;
  source_platform: string | null;
  hook: string | null;
  body: string | null;
  cta: string | null;
  funnel_stage: string | null;
  angle: string | null;
  topic: string | null;
  pipeline_status: string;
  scheduled_date: string | null;
  scheduled_time: string | null;
  post_format: string | null;
  repurpose_plan: string | null;
  voice_notes: string | null;
  why_it_works: string | null;
  posting_instructions: string | null;
  content_type?: string | null;
  script_mode?: string | null;
};

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function gcalLink(p: Sched) {
  if (!p.scheduled_date) return "#";
  const t = (p.scheduled_time || "09:00").slice(0, 5);
  const start = new Date(`${p.scheduled_date}T${t}:00`);
  const end = new Date(start.getTime() + 30 * 60000);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const details = [
    p.hook ? `HOOK: ${p.hook}` : "",
    p.post_format ? `FORMAT: ${FORMAT_LABEL[p.post_format] ?? p.post_format}` : "",
    p.cta ? `CTA: ${p.cta}` : "",
    p.body ? `\nSCRIPT:\n${p.body}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: `POST: ${p.title ?? "Content"}`,
    dates: `${fmt(start)}/${fmt(end)}`,
    details: details.slice(0, 8000),
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

export const Route = createFileRoute("/_authenticated/content-calendar")({
  component: ContentCalendar,
});

function CalendarPipelineHero({
  scheduled,
  ready,
  posted,
}: {
  scheduled: number;
  ready: number;
  posted: number;
}) {
  const stages: { label: string; value: number; spectrum: SpectrumPosition }[] = [
    { label: "Scheduled this month", value: scheduled, spectrum: "cold" },
    { label: "Ready to post", value: ready, spectrum: "mid" },
    { label: "Already posted", value: posted, spectrum: "hot" },
  ];
  const max = Math.max(1, scheduled);
  return (
    <div className="hover-lift relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-border bg-card p-5">
      <div className="glass-highlight pointer-events-none absolute inset-0 rounded-2xl" />
      <div className="relative">
        <div className="text-3xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          This Month's Pipeline
        </div>
        <div className="display-serif mt-0.5 text-2xl">Scheduled to posted</div>
      </div>
      <div className="relative flex flex-1 flex-col justify-center gap-2.5 py-3">
        {stages.map((s) => {
          const width = Math.max(4, Math.round((s.value / max) * 100));
          return (
            <div key={s.label} className="space-y-1">
              <div className="flex items-center justify-between text-2xs">
                <span className="font-medium">{s.label}</span>
                <span
                  className={`font-sans tabular-nums font-semibold ${SPECTRUM_TEXT_CLASS[s.spectrum]}`}
                >
                  {s.value}
                </span>
              </div>
              <div className="h-2 rounded bg-muted/30 overflow-hidden">
                <div
                  className="h-full rounded transition-all duration-500"
                  style={{ width: `${width}%`, background: SPECTRUM_VAR[s.spectrum] }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ContentCalendar() {
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const qc = useQueryClient();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [openPiece, setOpenPiece] = useState<Sched | null>(null);
  // The idea form: null = closed, {} = a new idea, a draft = editing one.
  const [ideaForm, setIdeaForm] = useState<IdeaDraft | null>(null);

  const { data: pieces = [] } = useQuery({
    queryKey: ["content-schedule", orgId],
    enabled: !!orgId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("content_pieces")
        .select(
          "id, title, platform, hook, body, cta, funnel_stage, angle, topic, pipeline_status, scheduled_date, scheduled_time, post_format, repurpose_plan, voice_notes, why_it_works, posting_instructions, tracking_id, content_type, script_mode",
        )
        .eq("org_id", orgId!)
        .not("scheduled_date", "is", null)
        .order("scheduled_date", { ascending: true });
      if (error) throw error;
      return (data ?? []) as unknown as Sched[];
    },
  });

  const markPosted = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("content_pieces")
        .update({ pipeline_status: "posted", posted_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["content-schedule"] });
      qc.invalidateQueries({ queryKey: ["content"] });
      toast.success("Marked posted");
      setOpenPiece(null);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  // Content Pipeline access — Admin/Growth Operator only. This is a UI
  // convenience gate; the real enforcement (never trusts this) lives
  // server-side in content-pipeline.server.ts, re-derived from `memberships`
  // on every call. useDevPreviewRole() lets Dev Bypass preview any role (set
  // from Home's role switcher) without touching real auth — see that hook's
  // doc comment.
  const { devBypass } = useAuth();
  const { role: realRole } = useRole();
  const { previewRole, active: devPreviewActive } = useDevPreviewRole();
  const effectiveRole = devPreviewActive && previewRole ? previewRole : realRole;
  const canViewPipeline =
    effectiveRole === "admin" || effectiveRole === "owner" || effectiveRole === "growth_ops";

  const pipelineFn = useServerFn(contentPipelineFn);
  const { data: pipelinePieces = [] } = useQuery({
    queryKey: ["content-pipeline", orgId, devBypass, effectiveRole],
    enabled: canViewPipeline && (devBypass || !!orgId),
    queryFn: async (): Promise<PipelinePiece[]> => {
      if (devBypass) return mockContentPipeline();
      return pipelineFn();
    },
    retry: false,
  });

  const dispatchReadyFn = useServerFn(dispatchContentReady);
  const updatePipelineFn = useServerFn(updateContentPipelineStatusFn);
  const [schedulingFor, setSchedulingFor] = useState<PipelinePiece | null>(null);
  const moveStatus = useMutation({
    mutationFn: async ({
      id,
      status,
      schedule,
    }: {
      id: string;
      status: string;
      schedule?: {
        scheduled_date: string;
        scheduled_time: string;
        post_format: string;
        repurpose_plan: string;
        voice_notes: string;
        why_it_works: string;
        posting_instructions: string;
      };
    }) => {
      if (devBypass) {
        // Dev Bypass never has a real session (no Bearer token to attach),
        // so the gated server fn would just 401 — this UI-only optimistic
        // path lets Pipeline drag/advance be previewed without a backend.
        toast.success("Dev Bypass preview — no write performed");
        return;
      }
      await updatePipelineFn({ data: { id, status, schedule } });
      if (status === "ready_to_post") {
        try {
          await dispatchReadyFn({ data: { contentId: id } });
        } catch (e) {
          console.warn("dispatch failed", e);
        }
      }
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ["content-pipeline"] });
      qc.invalidateQueries({ queryKey: ["content-schedule"] });
      qc.invalidateQueries({ queryKey: ["content"] });
      setSchedulingFor(null);
      if (vars.status === "ready_to_post")
        toast.success("Scheduled · added to the calendar and sent to the admin channel");
      else
        toast.success(
          "Moved to " + (PIPELINE.find((p) => p.key === vars.status)?.label ?? vars.status),
        );
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const weeks = useMemo(() => {
    const year = cursor.getFullYear(),
      month = cursor.getMonth();
    const lead = new Date(year, month, 1).getDay();
    const days = new Date(year, month + 1, 0).getDate();
    const total = Math.ceil((lead + days) / 7) * 7;
    const cells: { date: string; inMonth: boolean; items: Sched[] }[] = [];
    for (let i = 0; i < total; i++) {
      const dt = new Date(year, month, i - lead + 1);
      cells.push({ date: iso(dt), inMonth: dt.getMonth() === month, items: [] });
    }
    for (const p of pieces) {
      const slot = cells.find((c) => c.date === p.scheduled_date);
      if (slot) slot.items.push(p);
    }
    for (const c of cells)
      c.items.sort((a, b) => (a.scheduled_time ?? "").localeCompare(b.scheduled_time ?? ""));
    const out: (typeof cells)[] = [];
    for (let i = 0; i < cells.length; i += 7) out.push(cells.slice(i, i + 7));
    return out;
  }, [pieces, cursor]);

  const monthPieces = pieces.filter(
    (p) => (p.scheduled_date ?? "").slice(0, 7) === iso(cursor).slice(0, 7),
  );
  const today = iso(new Date());
  const upcoming = pieces.filter((p) => (p.scheduled_date ?? "") >= today).slice(0, 6);

  return (
    <>
      <TopBar
        title="Content Calendar"
        subtitle="Every approved post, scripted and scheduled — nothing left to figure out"
      />
      <div className="p-4 md:p-6 space-y-4">
        {canViewPipeline && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
            <div>
              <div className="text-sm font-medium">Got a content idea?</div>
              <div className="text-2xs text-muted-foreground">
                Tag it top, middle or bottom of funnel, then write a hook and notes or the full
                script. Give it a date to put it on the calendar.
              </div>
            </div>
            <Button size="sm" onClick={() => setIdeaForm({})}>
              <Plus className="mr-1.5 h-4 w-4" />
              New idea
            </Button>
          </div>
        )}
        {/* Page hero (B1) — this month's posting pipeline as a 3-stage funnel
            (scheduled -> ready -> posted reads naturally as cold->mid->hot),
            with the format-mix count as a companion tile so the grid fully
            covers itself instead of leaving empty tracks. cols=3 so hero
            (col-span-2) and the tall companion (col-span-1) sit side by side
            and fill the row exactly — cols=2 pushed the companion to a new,
            half-width row instead, since hero alone already claims both
            columns of a 2-col grid. */}
        <BentoGrid cols={3} rowHeight="8rem">
          <BentoCell span="hero">
            <CalendarPipelineHero
              scheduled={monthPieces.length}
              ready={monthPieces.filter((p) => p.pipeline_status === "ready_to_post").length}
              posted={monthPieces.filter((p) => p.pipeline_status === "posted").length}
            />
          </BentoCell>
          {/* One number: a single row is plenty on a phone, where "tall"
              would stretch it to two rows of empty card. */}
          <BentoCell span="tall" className="row-span-1 md:row-span-2">
            <div className="flex h-full flex-col gap-4 rounded-2xl border border-border bg-card p-4">
              <div className="flex items-center gap-2">
                <div className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-muted/60 text-foreground">
                  <FileText className="h-4 w-4" />
                </div>
                <div className="text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Long-form Queued
                </div>
              </div>
              <div className="flex flex-1 flex-col justify-center">
                <div className="font-sans text-4xl font-bold tabular-nums">
                  {
                    monthPieces.filter(
                      (p) => p.post_format === "long_form" || p.post_format === "long_to_short",
                    ).length
                  }
                </div>
                <div className="mt-1 text-2xs text-muted-foreground">Pieces queued this month</div>
              </div>
            </div>
          </BentoCell>
        </BentoGrid>

        <Card className="p-4">
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 w-8 p-0"
                onClick={() =>
                  setCursor((c) => {
                    const n = new Date(c);
                    n.setMonth(c.getMonth() - 1);
                    return n;
                  })
                }
              >
                ‹
              </Button>
              <div className="display-serif text-lg min-w-[190px] text-center">
                {cursor.toLocaleString("default", { month: "long", year: "numeric" })}
              </div>
              <Button
                size="sm"
                variant="outline"
                className="h-8 w-8 p-0"
                onClick={() =>
                  setCursor((c) => {
                    const n = new Date(c);
                    n.setMonth(c.getMonth() + 1);
                    return n;
                  })
                }
              >
                ›
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const d = new Date();
                  d.setDate(1);
                  d.setHours(0, 0, 0, 0);
                  setCursor(d);
                }}
              >
                Today
              </Button>
            </div>
            <div className="flex gap-2 flex-wrap">
              {Object.entries(FORMAT_LABEL).map(([k, v]) => (
                <span key={k} className={`text-3xs rounded border px-1.5 py-0.5 ${FMT_TONE[k]}`}>
                  {v}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-3xs uppercase tracking-wider text-muted-foreground mb-1">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="p-1 text-center font-semibold">
                {d}
              </div>
            ))}
          </div>
          <div className="space-y-1">
            {weeks.map((week, wi) => (
              <div key={wi} className="grid grid-cols-7 gap-1">
                {week.map((slot) => {
                  const isToday = slot.date === today;
                  return (
                    <div
                      key={slot.date}
                      className={`min-h-[110px] rounded-md border p-1.5 transition ${
                        isToday
                          ? "border-primary bg-primary/5 ring-1 ring-primary/40"
                          : slot.inMonth
                            ? "border-border bg-card hover:bg-muted/20"
                            : "border-border/40 bg-muted/10"
                      }`}
                    >
                      <div
                        className={`font-sans tabular-nums mb-1 text-xs ${isToday ? "text-primary font-bold" : slot.inMonth ? "text-foreground/80" : "text-muted-foreground/40"}`}
                      >
                        {Number(slot.date.slice(8, 10))}
                      </div>
                      <div className="space-y-1">
                        {slot.items.map((p) => (
                          <button
                            key={p.id}
                            onClick={() => setOpenPiece(p)}
                            className={`w-full text-left rounded border px-1.5 py-1 hover:brightness-125 transition ${FMT_TONE[p.post_format ?? ""] ?? "bg-muted text-muted-foreground border-border"}`}
                          >
                            <div className="flex items-center gap-1 text-4xs font-sans tabular-nums opacity-80">
                              <Clock className="h-2.5 w-2.5" />
                              {(p.scheduled_time ?? "").slice(0, 5) || "—"}
                              {p.pipeline_status === "posted" && (
                                <Check className="h-2.5 w-2.5 ml-auto" />
                              )}
                            </div>
                            <div className="text-3xs font-medium leading-tight line-clamp-2 mt-0.5">
                              {p.title || "(untitled)"}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </Card>

        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-2">
            Next up
          </h3>
          {upcoming.length === 0 ? (
            <Card className="p-8 text-center">
              <CalendarDays className="h-8 w-8 mx-auto mb-2 text-muted-foreground opacity-50" />
              <div className="text-sm font-medium">Nothing scheduled yet</div>
              <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
                Move a piece to <span className="font-mono">Ready to Post</span> in the content
                pipeline — you'll be asked for the day and time, and it lands right here fully
                scripted.
              </p>
            </Card>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {upcoming.map((p) => (
                <Card
                  key={p.id}
                  className="p-3 space-y-1.5 cursor-pointer hover:border-accent/50 transition"
                  onClick={() => setOpenPiece(p)}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-3xs font-sans tabular-nums text-muted-foreground">
                      {new Date(`${p.scheduled_date}T00:00:00`).toLocaleDateString(undefined, {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                      })}
                      {p.scheduled_time ? ` · ${p.scheduled_time.slice(0, 5)}` : ""}
                    </span>
                    <span
                      className={`text-4xs rounded border px-1 py-px ${FMT_TONE[p.post_format ?? ""] ?? "bg-muted text-muted-foreground border-border"}`}
                    >
                      {FORMAT_LABEL[p.post_format ?? ""] ?? p.platform}
                    </span>
                  </div>
                  <div className="text-sm font-medium leading-snug line-clamp-2">
                    {p.title || "(untitled)"}
                  </div>
                  {p.hook && (
                    <div className="text-2xs text-muted-foreground line-clamp-2 italic">
                      "{p.hook}"
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>

        {/* Content Pipeline (Draft -> Posted) — visually secondary, bottom
            of the page, Admin/Growth Operator only. The gate here is a UI
            convenience; real enforcement is server-side (see
            content-pipeline.server.ts) so this section rendering at all
            never depends on trusting the client. */}
        {canViewPipeline && (
          <div className="pt-2">
            <div className="mb-2 flex items-center gap-2">
              <Layers className="h-4 w-4 text-muted-foreground" />
              <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                Content Pipeline
              </h3>
              <span
                className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-4xs uppercase tracking-wider text-muted-foreground"
                title="Visible only to Owners, Admins and Growth Operators — enforced server-side, not just by hiding this section."
              >
                <ShieldCheck className="h-3 w-3" />
                Owner · Admin · Growth Ops
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
              {PIPELINE.map((col, colIdx) => {
                const items = pipelinePieces.filter(
                  (p) => (p.pipeline_status ?? "draft") === col.key,
                );
                return (
                  <div
                    key={col.key}
                    className="flex min-h-[260px] flex-col rounded-2xl border border-border bg-card shadow-sm"
                  >
                    <div className="flex items-center justify-between border-b border-border bg-background/20 px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-3xs uppercase ${col.tone}`}
                        >
                          {col.label}
                        </span>
                        <span className="text-2xs text-muted-foreground">{items.length}</span>
                      </div>
                      {col.key === "draft" && (
                        <button
                          type="button"
                          onClick={() => setIdeaForm({})}
                          className="inline-flex items-center gap-1 text-3xs font-medium text-accent hover:text-accent/80"
                        >
                          <Plus className="h-3 w-3" />
                          Idea
                        </button>
                      )}
                    </div>
                    <div
                      className="flex-1 space-y-2 overflow-y-auto p-2"
                      style={{ maxHeight: "60vh" }}
                    >
                      {items.length === 0 && (
                        <div className="py-6 text-center text-2xs italic text-muted-foreground">
                          Empty
                        </div>
                      )}
                      {items.map((p) => (
                        <div
                          key={p.id}
                          className="space-y-1.5 rounded-lg border border-border bg-background/70 p-2.5 shadow-sm transition-colors hover:border-accent/40"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setIdeaForm(ideaDraftOf(p))}
                              title="Edit this idea"
                              className="text-left text-xs font-medium leading-snug line-clamp-2 hover:text-accent"
                            >
                              {p.title || "(untitled)"}
                            </button>
                            {p.funnel_stage && (
                              <span
                                className={`shrink-0 inline-block rounded px-1 py-0.5 text-4xs font-mono uppercase ${pipelineFunnelChip(p.funnel_stage)}`}
                              >
                                {p.funnel_stage}
                              </span>
                            )}
                          </div>
                          {contentTypeLabel(p.funnel_stage, p.content_type) && (
                            <div className="text-3xs font-medium text-muted-foreground">
                              {contentTypeLabel(p.funnel_stage, p.content_type)}
                            </div>
                          )}
                          {p.hook && (
                            <div className="line-clamp-2 text-2xs text-muted-foreground">
                              {p.hook}
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <span className="text-3xs uppercase text-muted-foreground">
                              {p.source_platform || p.platform}
                            </span>
                            <div className="flex gap-1">
                              {colIdx > 0 && (
                                <button
                                  type="button"
                                  title="Move back"
                                  onClick={() =>
                                    moveStatus.mutate({
                                      id: p.id,
                                      status: PIPELINE[colIdx - 1].key,
                                    })
                                  }
                                  className="px-1 text-3xs text-muted-foreground hover:text-foreground"
                                >
                                  ←
                                </button>
                              )}
                              {colIdx < PIPELINE.length - 1 && (
                                <button
                                  type="button"
                                  title={
                                    PIPELINE[colIdx + 1].key === "ready_to_post"
                                      ? "Schedule it · lands on the content calendar"
                                      : "Advance"
                                  }
                                  onClick={() => {
                                    const next = PIPELINE[colIdx + 1].key;
                                    if (next === "ready_to_post") setSchedulingFor(p);
                                    else moveStatus.mutate({ id: p.id, status: next });
                                  }}
                                  className="px-1 text-3xs font-semibold text-accent hover:text-accent/80"
                                >
                                  →
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-2xs text-muted-foreground">
              New ideas land in <span className="font-mono">Draft</span>; click a card's title to
              edit it. When a piece moves to <span className="font-mono">Ready to Post</span> the
              team's posting-channel automation fires and it lands on the calendar above.
            </p>
          </div>
        )}
      </div>

      <PipelineScheduleDialog
        piece={schedulingFor}
        pending={moveStatus.isPending}
        onClose={() => setSchedulingFor(null)}
        onConfirm={(schedule) =>
          schedulingFor &&
          moveStatus.mutate({ id: schedulingFor.id, status: "ready_to_post", schedule })
        }
      />

      <ContentIdeaDialog
        open={ideaForm !== null}
        initial={ideaForm}
        devBypass={devBypass}
        onClose={() => setIdeaForm(null)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ["content-pipeline"] });
          qc.invalidateQueries({ queryKey: ["content-schedule"] });
          qc.invalidateQueries({ queryKey: ["content"] });
        }}
      />

      <Sheet open={!!openPiece} onOpenChange={(v) => !v && setOpenPiece(null)}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
          {openPiece && (
            <>
              <SheetHeader>
                <SheetTitle className="pr-8 leading-snug">
                  {openPiece.title || "(untitled)"}
                </SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-4 text-sm">
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="outline" className="font-sans tabular-nums text-3xs">
                    {openPiece.scheduled_date
                      ? new Date(`${openPiece.scheduled_date}T00:00:00`).toLocaleDateString(
                          undefined,
                          { weekday: "long", month: "long", day: "numeric" },
                        )
                      : "Unscheduled"}
                  </Badge>
                  {openPiece.scheduled_time && (
                    <Badge variant="outline" className="font-sans tabular-nums text-3xs">
                      {openPiece.scheduled_time.slice(0, 5)}
                    </Badge>
                  )}
                  <Badge className="text-3xs">
                    {FORMAT_LABEL[openPiece.post_format ?? ""] ?? openPiece.platform}
                  </Badge>
                  {openPiece.funnel_stage && (
                    <Badge variant="secondary" className="text-3xs">
                      {openPiece.funnel_stage}
                      {contentTypeLabel(openPiece.funnel_stage, openPiece.content_type ?? null)
                        ? ` · ${contentTypeLabel(openPiece.funnel_stage, openPiece.content_type ?? null)}`
                        : ""}
                    </Badge>
                  )}
                  {openPiece.pipeline_status === "posted" && (
                    <Badge variant="secondary" className="text-3xs">
                      Posted
                    </Badge>
                  )}
                </div>

                <TrackingIdField
                  key={openPiece.id}
                  pieceId={openPiece.id}
                  initial={openPiece.tracking_id ?? ""}
                  devBypass={devBypass}
                  onSaved={(v) => {
                    setOpenPiece((p) => (p ? { ...p, tracking_id: v } : p));
                    qc.invalidateQueries({ queryKey: ["content-schedule"] });
                  }}
                />

                {openPiece.hook && (
                  <Block icon={Target} title="Hook — say this first">
                    <p className="italic">"{openPiece.hook}"</p>
                  </Block>
                )}

                <Block
                  icon={FileText}
                  title={openPiece.script_mode === "hook_notes" ? "Notes" : "Full script"}
                >
                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed">
                    {openPiece.body ||
                      (openPiece.script_mode === "hook_notes"
                        ? "No notes — just the hook."
                        : "No script written yet.")}
                  </pre>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => {
                      navigator.clipboard.writeText(openPiece.body ?? "");
                      toast.success("Script copied");
                    }}
                  >
                    <Copy className="h-3.5 w-3.5 mr-1.5" />
                    Copy script
                  </Button>
                </Block>

                {openPiece.voice_notes && (
                  <Block icon={Mic2} title="How it should sound">
                    <p className="whitespace-pre-wrap">{openPiece.voice_notes}</p>
                  </Block>
                )}
                {openPiece.cta && (
                  <Block icon={Target} title="Call to action">
                    <p className="whitespace-pre-wrap">{openPiece.cta}</p>
                  </Block>
                )}
                {openPiece.repurpose_plan && (
                  <Block icon={Repeat} title="Repurpose plan">
                    <p className="whitespace-pre-wrap">{openPiece.repurpose_plan}</p>
                  </Block>
                )}
                {openPiece.why_it_works && (
                  <Block icon={Lightbulb} title="Why this works">
                    <p className="whitespace-pre-wrap">{openPiece.why_it_works}</p>
                  </Block>
                )}
                {openPiece.posting_instructions && (
                  <Block icon={Clock} title="Posting instructions">
                    <p className="whitespace-pre-wrap">{openPiece.posting_instructions}</p>
                  </Block>
                )}

                <div className="flex flex-wrap gap-2 pt-2">
                  {canViewPipeline && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setIdeaForm(ideaDraftOf(openPiece));
                        setOpenPiece(null);
                      }}
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" />
                      Edit
                    </Button>
                  )}
                  <Button size="sm" asChild variant="outline">
                    <a href={gcalLink(openPiece)} target="_blank" rel="noreferrer">
                      <CalendarPlus className="h-3.5 w-3.5 mr-1.5" />
                      Add to Google Calendar
                    </a>
                  </Button>
                  {openPiece.pipeline_status !== "posted" && (
                    <Button
                      size="sm"
                      onClick={() => markPosted.mutate(openPiece.id)}
                      disabled={markPosted.isPending}
                    >
                      <Check className="h-3.5 w-3.5 mr-1.5" />
                      Mark posted
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function Block({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Target;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-card/60 p-3">
      <div className="flex items-center gap-1.5 text-3xs uppercase tracking-wider text-muted-foreground mb-1.5">
        <Icon className="h-3 w-3" />
        {title}
      </div>
      {children}
    </div>
  );
}

/** Moved here (from Content Command Center) with the rest of the Pipeline —
 * the "advance to Ready to Post" scheduling step. Reuses this file's own
 * FORMAT_LABEL instead of a second, differently-worded format list. */
function PipelineScheduleDialog({
  piece,
  pending,
  onClose,
  onConfirm,
}: {
  piece: PipelinePiece | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: (s: {
    scheduled_date: string;
    scheduled_time: string;
    post_format: string;
    repurpose_plan: string;
    voice_notes: string;
    why_it_works: string;
    posting_instructions: string;
  }) => void;
}) {
  const tomorrow = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }, []);
  const guessFormat = (platform?: string) =>
    platform === "youtube" || platform === "vsl"
      ? "long_form"
      : platform === "story_sequence"
        ? "story"
        : platform === "email"
          ? "email"
          : platform === "carousel" || platform === "post"
            ? "carousel"
            : "short_form";

  const [date, setDate] = useState(tomorrow);
  const [time, setTime] = useState("18:00");
  const [format, setFormat] = useState(guessFormat(piece?.platform));
  const [repurpose, setRepurpose] = useState("");
  const [voice, setVoice] = useState("");
  const [why, setWhy] = useState("");
  const [instr, setInstr] = useState("");

  const [seeded, setSeeded] = useState<string | null>(null);
  if (piece && seeded !== piece.id) {
    setSeeded(piece.id);
    setDate(tomorrow);
    setTime("18:00");
    setFormat(guessFormat(piece.platform));
    setRepurpose("");
    setVoice("");
    setWhy("");
    setInstr("");
  }

  return (
    <Dialog
      open={!!piece}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Schedule this post</DialogTitle>
        </DialogHeader>
        {piece && (
          <div className="space-y-3">
            <div className="rounded-md border border-border bg-muted/20 p-2.5">
              <div className="text-xs font-medium">{piece.title || "(untitled)"}</div>
              {piece.hook && (
                <div className="text-2xs text-muted-foreground mt-0.5 line-clamp-2 italic">
                  "{piece.hook}"
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Post on</Label>
                <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">At</Label>
                <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Format</Label>
              <Select value={format} onValueChange={setFormat}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(FORMAT_LABEL).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">How it should sound (voice / delivery notes)</Label>
              <Textarea
                rows={2}
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                placeholder="Calm, matter-of-fact, no hype. Talk to camera, walking."
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Repurpose plan</Label>
              <Textarea
                rows={2}
                value={repurpose}
                onChange={(e) => setRepurpose(e.target.value)}
                placeholder="Cut 3 clips from 4:10, 8:30, 12:05 → Reels next week."
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Why this works</Label>
              <Textarea
                rows={2}
                value={why}
                onChange={(e) => setWhy(e.target.value)}
                placeholder="Proof angle for solution-aware viewers — mirrors the top objection from intakes."
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Posting instructions</Label>
              <Textarea
                rows={2}
                value={instr}
                onChange={(e) => setInstr(e.target.value)}
                placeholder="Caption + first comment, pin the CTA, reply to DMs within the hour."
              />
            </div>
            <Button
              className="w-full"
              disabled={pending || !date}
              onClick={() =>
                onConfirm({
                  scheduled_date: date,
                  scheduled_time: time,
                  post_format: format,
                  repurpose_plan: repurpose,
                  voice_notes: voice,
                  why_it_works: why,
                  posting_instructions: instr,
                })
              }
            >
              {pending ? "Scheduling…" : "Confirm · add to content calendar"}
            </Button>
            <p className="text-2xs text-muted-foreground">
              This moves the piece to <span className="font-mono">Ready to Post</span>, drops it on
              the calendar for that day/time, and pings the admin channel with the script.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The short id this piece's links carry as utm_content (e.g.
 * reel-1114-layoff). A lead arriving with a matching utm_content — any case —
 * is linked to this piece, so Content-to-Cash and the top-sources reports can
 * rank individual posts. Unique per workspace.
 */
function TrackingIdField({
  pieceId,
  initial,
  devBypass,
  onSaved,
}: {
  pieceId: string;
  initial: string;
  devBypass: boolean;
  onSaved: (value: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const trimmed = value.trim();
  const invalid = trimmed !== "" && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(trimmed);
  const save = useMutation({
    mutationFn: async () => {
      if (devBypass) return;
      // tracking_id is ahead of the generated types (20261114120000).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any)
        .from("content_pieces")
        .update({ tracking_id: trimmed || null })
        .eq("id", pieceId);
      if (error) {
        if (error.code === "23505")
          throw new Error(`"${trimmed}" is already the tracking id of another piece.`);
        throw error;
      }
    },
    onSuccess: () => {
      toast.success(trimmed ? "Tracking id saved" : "Tracking id cleared");
      onSaved(trimmed || null);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-1">
      <Label className="text-xs">Tracking id (utm_content)</Label>
      <div className="flex gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="reel-1114-layoff"
          className="h-8 font-mono text-xs"
        />
        <Button
          size="sm"
          variant="outline"
          className="h-8"
          disabled={save.isPending || invalid || trimmed === initial.trim()}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
      </div>
      <p className={cn("text-3xs", invalid ? "text-destructive" : "text-muted-foreground")}>
        {invalid
          ? "Letters, numbers, - and _ only, up to 64 characters."
          : "Put this in the post's link as utm_content and leads from it are credited to this piece."}
      </p>
    </div>
  );
}
