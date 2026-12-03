import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { TopBar } from "@/components/app-sidebar";
import { StatCard } from "@/components/stat-card";
import { useState, useMemo, useRef } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Plus,
  Search,
  Users,
  Star,
  Trash2,
  Pencil,
  CheckSquare,
  Square,
  Video,
  Sparkles,
  Loader2,
  DollarSign,
  AlertTriangle,
  Headphones,
  Link2,
  Upload,
  CalendarClock,
  PlayCircle,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { HIRING_REGIONS, getHiringFormTokenFn } from "@/lib/hiring.functions";
import { answerOf, answersTo, questionsOf } from "@/lib/hiring-form";
import { useRole } from "@/hooks/use-role";
import { KanbanBoard } from "@/components/kanban-board";
import { CHIP_TONE_CLASSES, type ChipTone } from "@/components/ui/badge";
import { BentoGrid, BentoCell } from "@/components/bento-grid";
import { SPECTRUM_VAR, SPECTRUM_TEXT_CLASS, type SpectrumPosition } from "@/lib/spectrum";

export const Route = createFileRoute("/_authenticated/hiring")({ component: Hiring });

const STAGES = [
  { key: "applied", label: "Applied", tone: "default" },
  { key: "needs_grading", label: "To review", tone: "warning" },
  { key: "interview_worthy", label: "Interview Worthy", tone: "info" },
  { key: "trial_call", label: "Trial Call", tone: "info" },
  { key: "offer_sent", label: "Offer Sent", tone: "warning" },
  { key: "hired", label: "Hired", tone: "success" },
  { key: "rejected", label: "Rejected", tone: "destructive" },
] as const satisfies { key: string; label: string; tone: ChipTone }[];
type Stage = (typeof STAGES)[number]["key"];

const ROLES = ["setter", "closer", "dialer"] as const;
const ROLE_TABS: { key: (typeof ROLES)[number]; label: string }[] = [
  { key: "closer", label: "Closer" },
  { key: "setter", label: "Setter" },
  { key: "dialer", label: "Dialer" },
];
const fmtMoney = (cents: number) => `$${Math.round(cents / 100).toLocaleString()}`;

// Time-range filter (item: Hiring time range) — a small local preset set
// scoped to this page only, deliberately NOT the shared useDateRange()
// context: that context is global/persisted and drives unrelated pages
// (dashboard, closer, attribution…), so filtering Hiring by application
// date must not also silently change what date range those other pages show.
// Filters on hiring_applicants.applied_at, the only real timestamp this
// table has for "when did this candidate show up."
const HIRING_RANGE_PRESETS = [
  "all",
  "today",
  "this_week",
  "this_month",
  "last_30",
  "last_90",
  "this_quarter",
  "custom",
] as const;
type HiringRangePreset = (typeof HIRING_RANGE_PRESETS)[number];
const HIRING_RANGE_LABELS: Record<HiringRangePreset, string> = {
  all: "All time",
  today: "Today",
  this_week: "This week",
  this_month: "This month",
  last_30: "Last 30 days",
  last_90: "Last 90 days",
  this_quarter: "This quarter",
  custom: "Custom range",
};
function hiringRangeToDates(
  preset: HiringRangePreset,
  customFrom: string,
  customTo: string,
): { from: string; to: string } | null {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const now = new Date();
  switch (preset) {
    case "all":
      return null;
    case "today":
      return { from: iso(now), to: iso(now) };
    case "this_week": {
      const day = now.getDay();
      const monday = new Date(now);
      monday.setDate(now.getDate() - ((day + 6) % 7));
      return { from: iso(monday), to: iso(now) };
    }
    case "this_month":
      return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
    case "last_30": {
      const d = new Date(now);
      d.setDate(d.getDate() - 29);
      return { from: iso(d), to: iso(now) };
    }
    case "last_90": {
      const d = new Date(now);
      d.setDate(d.getDate() - 89);
      return { from: iso(d), to: iso(now) };
    }
    case "this_quarter": {
      const q = Math.floor(now.getMonth() / 3);
      return { from: iso(new Date(now.getFullYear(), q * 3, 1)), to: iso(now) };
    }
    case "custom":
      return { from: customFrom, to: customTo };
  }
}

// Candidate sort — only fields that actually exist on hiring_applicants.
// Deliberately does NOT include revenue/closes/close-rate/calls-booked/
// calls-showed/qualified-conversations: no such columns exist on this table
// and no verified link exists from a candidate to a hired rep's real
// performance rows (calls/setter_activity key on name, not on
// hiring_applicants.id) — see the report at the end of this pass. Sorting
// on invented numbers would be fabricating candidate performance, which is
// explicitly not allowed here.
const HIRING_SORTS = [
  { key: "applied_desc", label: "Applied (newest)" },
  { key: "applied_asc", label: "Applied (oldest)" },
  { key: "name_asc", label: "Name (A–Z)" },
  { key: "years_exp_desc", label: "Years experience (high–low)" },
  { key: "stated_cash_desc", label: "Stated recent cash (high–low)" },
] as const;
type HiringSortKey = (typeof HIRING_SORTS)[number]["key"];
function sortApplicants(list: Applicant[], key: HiringSortKey): Applicant[] {
  const sorted = [...list];
  switch (key) {
    case "applied_desc":
      return sorted.sort((a, b) => b.applied_at.localeCompare(a.applied_at));
    case "applied_asc":
      return sorted.sort((a, b) => a.applied_at.localeCompare(b.applied_at));
    case "name_asc":
      return sorted.sort((a, b) => a.full_name.localeCompare(b.full_name));
    case "years_exp_desc":
      return sorted.sort((a, b) => (b.years_experience ?? -1) - (a.years_experience ?? -1));
    case "stated_cash_desc":
      return sorted.sort(
        (a, b) =>
          (b.recent_monthly_cash_collected_cents ?? -1) -
          (a.recent_monthly_cash_collected_cents ?? -1),
      );
  }
}

type Applicant = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role_applied: string;
  stage: string;
  ai_score: number | null;
  ai_reasoning: string | null;
  source: string | null;
  years_experience: number | null;
  niche: string | null;
  notes: string | null;
  region?: string | null;
  last_shown_at: string | null;
  applied_at: string;
  loom_url?: string | null;
  loom_transcript?: string | null;
  ai_recommended_stage?: string | null;
  ai_transcript_summary?: string | null;
  ai_stated_role?: string | null;
  historical_cash_collected_cents?: number | null;
  recent_monthly_cash_collected_cents?: number | null;
  portfolio_url?: string | null;
  audio_url?: string | null;
  resume_url?: string | null;
  responses?: Record<string, unknown> | null;
};

function Hiring() {
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const { devBypass } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Applicant | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [answerFilters, setAnswerFilters] = useState<{ q: string; v: string }[]>([]);
  const { canManage } = useRole();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<(typeof ROLES)[number]>("closer");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [regionFilter, setRegionFilter] = useState<Set<string>>(new Set());
  const [rangePreset, setRangePreset] = useState<HiringRangePreset>("all");
  const todayIso = () => new Date().toISOString().slice(0, 10);
  const [customFrom, setCustomFrom] = useState(todayIso);
  const [customTo, setCustomTo] = useState(todayIso);
  const [sortKey, setSortKey] = useState<HiringSortKey>("applied_desc");
  const activeRange = hiringRangeToDates(rangePreset, customFrom, customTo);
  const hasActiveFilters =
    regionFilter.size > 0 ||
    rangePreset !== "all" ||
    query.trim() !== "" ||
    answerFilters.length > 0;
  const clearFilters = () => {
    setAnswerFilters([]);
    setRegionFilter(new Set());
    setRangePreset("all");
    setQuery("");
  };

  // devBypass has no real session, so reads succeed empty under RLS and writes
  // 401 — same rationale as team-calendar.tsx's mockCals/mockBlocks.
  const [mockApplicants, setMockApplicants] = useState<Applicant[]>(() =>
    devBypass ? sampleApplicants() : [],
  );

  const { data: applicantsQuery } = useQuery({
    queryKey: ["hiring", orgId],
    enabled: !!orgId && !devBypass,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hiring_applicants")
        .select("*")
        .eq("org_id", orgId!)
        .order("applied_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Applicant[];
    },
  });
  const applicants = devBypass ? mockApplicants : applicantsQuery;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = (applicants ?? []).filter((a) => {
      if (q) {
        const hit = [
          a.full_name,
          a.email,
          a.niche,
          a.source,
          a.notes,
          ...Object.values(a.responses ?? {}).map((v) => String(v ?? "")),
        ].some((v) => (v ?? "").toLowerCase().includes(q));
        if (!hit) return false;
      }
      if (regionFilter.size > 0 && !(a.region && regionFilter.has(a.region))) return false;
      if (answerFilters.some((f) => answerOf(a, f.q) !== f.v)) return false;
      if (activeRange) {
        const appliedDate = a.applied_at.slice(0, 10);
        if (appliedDate < activeRange.from || appliedDate > activeRange.to) return false;
      }
      return true;
    });
    return sortApplicants(matched, sortKey);
  }, [applicants, query, regionFilter, activeRange, sortKey, answerFilters]);

  const byStageFor = (role: string) => {
    const m = new Map<Stage, Applicant[]>();
    STAGES.forEach((s) => m.set(s.key, []));
    for (const a of filtered) {
      if (a.role_applied !== role) continue;
      const s = STAGES.find((x) => x.key === a.stage)?.key ?? "applied";
      m.get(s)!.push(a);
    }
    return m;
  };

  const create = useMutation({
    mutationFn: async (f: FormData) => {
      const draft = {
        full_name: String(f.get("full_name") || ""),
        email: String(f.get("email") || "") || null,
        phone: String(f.get("phone") || "") || null,
        role_applied: String(f.get("role_applied") || "setter"),
        region: String(f.get("region") || "") || null,
        source: String(f.get("source") || "") || null,
        niche: String(f.get("niche") || "") || null,
        years_experience: Number(f.get("years_experience") || 0) || null,
        notes: String(f.get("notes") || "") || null,
        portfolio_url: String(f.get("portfolio_url") || "") || null,
        audio_url: String(f.get("audio_url") || "") || null,
      };
      const resumeFile = f.get("resume") as File | null;
      if (devBypass) {
        const row: Applicant = {
          id: crypto.randomUUID(),
          ...draft,
          ai_score: null,
          ai_reasoning: null,
          ai_recommended_stage: null,
          stage: "applied",
          last_shown_at: null,
          applied_at: new Date().toISOString(),
          loom_url: null,
          loom_transcript: null,
          ai_transcript_summary: null,
          ai_stated_role: null,
          historical_cash_collected_cents: null,
          recent_monthly_cash_collected_cents: null,
          resume_url: resumeFile && resumeFile.size > 0 ? resumeFile.name : null,
        };
        setMockApplicants((prev) => [row, ...prev]);
        return;
      }
      let resume_url: string | null = null;
      if (resumeFile && resumeFile.size > 0) {
        const path = `${orgId}/${Date.now()}-${resumeFile.name.replace(/[^\w.-]/g, "_")}`;
        const { error: upErr } = await supabase.storage
          .from("applicant-resumes")
          .upload(path, resumeFile, { contentType: resumeFile.type || undefined });
        if (upErr) throw new Error(`Resume upload failed: ${upErr.message}`);
        resume_url = path;
      }
      const { error } = await supabase.from("hiring_applicants").insert({
        org_id: orgId!,
        ...draft,
        resume_url,
        stage: "applied",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Applicant added");
      if (!devBypass) qc.invalidateQueries({ queryKey: ["hiring"] });
      setOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const update = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<Applicant> }) => {
      if (devBypass) {
        setMockApplicants((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
        return;
      }
      const { error } = await supabase
        .from("hiring_applicants")
        .update(patch as never)
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      if (!devBypass) qc.invalidateQueries({ queryKey: ["hiring"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const bulkMove = useMutation({
    mutationFn: async ({ ids, stage }: { ids: string[]; stage: Stage }) => {
      if (devBypass) {
        const idSet = new Set(ids);
        setMockApplicants((prev) =>
          prev.map((a) =>
            idSet.has(a.id) ? { ...a, stage, last_shown_at: new Date().toISOString() } : a,
          ),
        );
        return;
      }
      const { error } = await supabase
        .from("hiring_applicants")
        .update({ stage, last_shown_at: new Date().toISOString() })
        .in("id", ids);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Updated");
      setSelectedIds(new Set());
      if (!devBypass) qc.invalidateQueries({ queryKey: ["hiring"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to update"),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (devBypass) {
        setMockApplicants((prev) => prev.filter((a) => a.id !== id));
        return;
      }
      const { error } = await supabase.from("hiring_applicants").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Removed");
      setEditing(null);
      if (!devBypass) qc.invalidateQueries({ queryKey: ["hiring"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed to remove"),
  });

  const toggleSel = (id: string) => {
    setSelectedIds((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const total = applicants?.length ?? 0;
  const hired = applicants?.filter((a) => a.stage === "hired").length ?? 0;
  const interviewWorthy =
    applicants?.filter((a) => a.stage === "interview_worthy" || a.stage === "trial_call").length ??
    0;
  const weekAgo = new Date(Date.now() - 7 * 86400e3).toISOString();
  const lastWeek = applicants?.filter((a) => a.applied_at >= weekAgo).length ?? 0;
  const questions = useMemo(() => questionsOf(applicants ?? []), [applicants]);

  return (
    <>
      <TopBar
        title="Sales Team Hiring"
        subtitle="Applicant pipeline · filter by form answers · drag to move stages"
      />
      <div className="p-6 space-y-5">
        {/* Sticky on scroll — the Kanban board below can run long, so the
            headline counts stay visible instead of scrolling out of view.
            top-[155px] docks it directly below the two stacked sticky headers
            above (LiveTicker 32px + TopBar's measured ~123px on this page). */}
        <div className="sticky top-[155px] z-10 -mx-6 bg-background/95 px-6 pb-3 pt-1 backdrop-blur">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard
              label="Total applicants"
              value={total}
              icon={<Users className="h-4 w-4" />}
              spectrum="cold"
            />
            <StatCard label="Interview / Trial" value={interviewWorthy} spectrum="mid" />
            <StatCard label="Hired" value={hired} spectrum="hot" />
            <StatCard label="Applied in the last 7 days" value={lastWeek} spectrum="cold" />
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search by name, email, niche, notes…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-8 h-9"
            />
          </div>
          {selectedIds.size > 0 && (
            <div className="flex items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2 py-1">
              <span className="text-xs text-muted-foreground">{selectedIds.size} selected</span>
              <Select
                onValueChange={(v) =>
                  bulkMove.mutate({ ids: Array.from(selectedIds), stage: v as Stage })
                }
              >
                <SelectTrigger className="h-7 w-40 text-xs">
                  <SelectValue placeholder="Move to…" />
                </SelectTrigger>
                <SelectContent>
                  {STAGES.map((s) => (
                    <SelectItem key={s.key} value={s.key}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">
            {canManage && (
              <Button size="sm" variant="outline" onClick={() => setConnectOpen(true)}>
                <Link2 className="h-4 w-4" />
                Connect a form
              </Button>
            )}
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="h-4 w-4" />
                  Add applicant
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>New applicant</DialogTitle>
                </DialogHeader>
                <ApplicantForm onSubmit={(f) => create.mutate(f)} pending={create.isPending} />
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Region / time-range / sort filters — combine with the search box
            and role tabs above rather than resetting them; all of it feeds
            the same `filtered` list that both the Kanban board and the
            per-stage counts read from. */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/10 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-3xs font-semibold uppercase tracking-wide text-muted-foreground">
              Region
            </span>
            {HIRING_REGIONS.map((r) => {
              const active = regionFilter.has(r);
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() =>
                    setRegionFilter((prev) => {
                      const next = new Set(prev);
                      if (next.has(r)) next.delete(r);
                      else next.add(r);
                      return next;
                    })
                  }
                  aria-pressed={active}
                  className={`cursor-pointer rounded-full border px-2 py-0.5 text-3xs font-medium transition ${
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {r}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-3xs font-semibold uppercase tracking-wide text-muted-foreground">
              Applied
            </span>
            <Select
              value={rangePreset}
              onValueChange={(v) => setRangePreset(v as HiringRangePreset)}
            >
              <SelectTrigger className="h-7 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HIRING_RANGE_PRESETS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {HIRING_RANGE_LABELS[p]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {rangePreset === "custom" && (
              <>
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="h-7 w-32 text-xs"
                />
                <span className="text-3xs text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="h-7 w-32 text-xs"
                />
              </>
            )}
            {activeRange && (
              <span className="font-sans text-3xs tabular-nums text-muted-foreground">
                {activeRange.from} → {activeRange.to}
              </span>
            )}
          </div>

          {questions.length > 0 && (
            <AnswerFilter
              questions={questions}
              applicants={applicants ?? []}
              onAdd={(f) => setAnswerFilters((prev) => [...prev.filter((x) => x.q !== f.q), f])}
            />
          )}

          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-3xs font-semibold uppercase tracking-wide text-muted-foreground">
              Sort
            </span>
            <Select value={sortKey} onValueChange={(v) => setSortKey(v as HiringSortKey)}>
              <SelectTrigger className="h-7 w-48 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HIRING_SORTS.map((s) => (
                  <SelectItem key={s.key} value={s.key}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="cursor-pointer text-3xs font-medium text-primary hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>

        {/* Active-filter summary — "selected filters are clearly visible"
            even once the pill row above scrolls out of view. */}
        {hasActiveFilters && (
          <div className="text-3xs text-muted-foreground">
            Showing {filtered.length} of {applicants?.length ?? 0} applicants
            {regionFilter.size > 0 && <> · Region: {Array.from(regionFilter).join(", ")}</>}
            {rangePreset !== "all" && activeRange && (
              <>
                {" "}
                · Applied {HIRING_RANGE_LABELS[rangePreset]} ({activeRange.from} → {activeRange.to})
              </>
            )}
            {query.trim() && <> · Search: "{query.trim()}"</>}
          </div>
        )}
        {answerFilters.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {answerFilters.map((f) => (
              <button
                key={f.q}
                type="button"
                onClick={() => setAnswerFilters((prev) => prev.filter((x) => x.q !== f.q))}
                className="flex max-w-full items-center gap-1 rounded-full border border-primary/50 bg-primary/10 px-2.5 py-0.5 text-2xs"
                title="Remove this filter"
              >
                <span className="truncate text-muted-foreground">{f.q}:</span>
                <span className="truncate font-medium">{f.v}</span>
                <XCircle className="h-3 w-3 shrink-0" />
              </button>
            ))}
          </div>
        )}

        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as (typeof ROLES)[number]);
            setSelectedIds(new Set());
          }}
        >
          {/* Pill-style role filter — same underlying tab-switch behavior, rounded-full
              filled-when-active treatment instead of the default underline tabs. */}
          <TabsList className="h-auto gap-1.5 bg-transparent p-0">
            {ROLE_TABS.map((t) => {
              const roleApplicants = (applicants ?? []).filter((a) => a.role_applied === t.key);
              return (
                <TabsTrigger
                  key={t.key}
                  value={t.key}
                  className="rounded-full border border-border bg-card px-3 py-1.5 text-xs data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-none"
                >
                  {t.label} · {roleApplicants.length}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {ROLE_TABS.map((t) => {
            const roleApplicants = filtered.filter((a) => a.role_applied === t.key);
            const roleHired = roleApplicants.filter((a) => a.stage === "hired").length;
            return (
              <TabsContent key={t.key} value={t.key} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <StatCard
                    label={`${t.label}s in pipeline`}
                    value={roleApplicants.length}
                    icon={<Users className="h-4 w-4" />}
                    spectrum="cold"
                  />
                  <StatCard label="Hired" value={roleHired} spectrum="hot" />
                </div>
                <KanbanBoard
                  layout="scroll"
                  columns={STAGES.map((s) => ({ key: s.key, label: s.label, tone: s.tone }))}
                  itemsByColumn={byStageFor(t.key)}
                  onDropItem={(id, stage) =>
                    update.mutate({
                      id,
                      patch: { stage: stage as Stage, last_shown_at: new Date().toISOString() },
                    })
                  }
                  renderCard={(a) => {
                    const sel = selectedIds.has(a.id);
                    return (
                      <div className={sel ? "-m-2 rounded-md border border-primary p-2" : ""}>
                        <div className="flex items-start justify-between gap-2">
                          <button
                            onClick={() => toggleSel(a.id)}
                            className="mt-0.5 text-muted-foreground hover:text-foreground"
                          >
                            {sel ? (
                              <CheckSquare className="h-3.5 w-3.5" />
                            ) : (
                              <Square className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <div className="flex-1 min-w-0">
                            <button onClick={() => setEditing(a)} className="text-left w-full">
                              <div className="font-medium text-sm leading-tight truncate">
                                {a.full_name}
                              </div>
                              <div className="text-3xs text-muted-foreground capitalize">
                                {a.role_applied} · {a.niche ?? "—"}
                                {a.region && <> · {a.region}</>}
                              </div>
                            </button>
                          </div>
                        </div>
                        {(a.recent_monthly_cash_collected_cents ||
                          a.historical_cash_collected_cents) && (
                          <div className="mt-1 flex items-center gap-1 text-3xs text-[color:var(--color-success)]">
                            <DollarSign className="h-3 w-3" />
                            {a.recent_monthly_cash_collected_cents
                              ? `${fmtMoney(a.recent_monthly_cash_collected_cents)}/mo recent`
                              : ""}
                            {a.recent_monthly_cash_collected_cents &&
                            a.historical_cash_collected_cents
                              ? " · "
                              : ""}
                            {a.historical_cash_collected_cents
                              ? `${fmtMoney(a.historical_cash_collected_cents)} lifetime`
                              : ""}
                          </div>
                        )}
                        <div className="mt-1.5 flex items-center gap-2 text-3xs text-muted-foreground">
                          {a.loom_url && (
                            <button
                              onClick={() => window.open(a.loom_url!, "_blank", "noreferrer")}
                              className="flex items-center gap-1 hover:text-foreground"
                            >
                              <PlayCircle className="h-3 w-3" /> Watch Loom
                            </button>
                          )}
                          <button
                            onClick={() => setEditing(a)}
                            className="flex items-center gap-1 hover:text-foreground"
                          >
                            <CalendarClock className="h-3 w-3" /> Schedule
                          </button>
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-3xs text-muted-foreground">
                          <span>Applied {new Date(a.applied_at).toLocaleDateString()}</span>
                          {a.last_shown_at && (
                            <span>Moved {new Date(a.last_shown_at).toLocaleDateString()}</span>
                          )}
                        </div>
                      </div>
                    );
                  }}
                />
              </TabsContent>
            );
          })}
        </Tabs>

        <Dialog
          open={!!editing}
          onOpenChange={(o) => {
            if (!o) setEditing(null);
          }}
        >
          <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Pencil className="h-4 w-4" /> {editing?.full_name}
              </DialogTitle>
            </DialogHeader>
            {editing && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-muted-foreground">Email:</span> {editing.email ?? "—"}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Phone:</span> {editing.phone ?? "—"}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Experience:</span>{" "}
                    {editing.years_experience ?? "—"}y
                  </div>
                  <div>
                    <span className="text-muted-foreground">Niche:</span> {editing.niche ?? "—"}
                  </div>
                  <div>
                    <span className="text-muted-foreground">Source:</span> {editing.source ?? "—"}
                  </div>
                </div>

                {(editing.portfolio_url || editing.audio_url || editing.resume_url) && (
                  <div className="flex flex-wrap gap-2 text-2xs">
                    {editing.portfolio_url && (
                      <a
                        href={editing.portfolio_url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:text-foreground"
                      >
                        <Link2 className="h-3 w-3" /> Portfolio
                      </a>
                    )}
                    {editing.audio_url && (
                      <a
                        href={editing.audio_url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:text-foreground"
                      >
                        <Headphones className="h-3 w-3" /> Audio application
                      </a>
                    )}
                    {editing.resume_url && (
                      <span className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-muted-foreground">
                        <Upload className="h-3 w-3" /> {editing.resume_url.split("/").pop()}
                      </span>
                    )}
                  </div>
                )}

                {(editing.historical_cash_collected_cents ||
                  editing.recent_monthly_cash_collected_cents) && (
                  <div className="rounded-md border border-[color:var(--color-success)]/30 bg-[color:var(--color-success)]/5 p-3 grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-muted-foreground">Recent monthly cash (stated)</span>
                      <div className="font-sans tabular-nums text-sm text-[color:var(--color-success)]">
                        {editing.recent_monthly_cash_collected_cents
                          ? fmtMoney(editing.recent_monthly_cash_collected_cents)
                          : "—"}
                      </div>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Historical cash (stated)</span>
                      <div className="font-sans tabular-nums text-sm text-[color:var(--color-success)]">
                        {editing.historical_cash_collected_cents
                          ? fmtMoney(editing.historical_cash_collected_cents)
                          : "—"}
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Role applied for</Label>
                    <Select
                      value={editing.role_applied}
                      onValueChange={(v) => {
                        update.mutate({ id: editing.id, patch: { role_applied: v } });
                        setEditing({ ...editing, role_applied: v });
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {ROLES.map((r) => (
                          <SelectItem key={r} value={r}>
                            {r}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Stage</Label>
                    <Select
                      value={editing.stage}
                      onValueChange={(v) => {
                        update.mutate({
                          id: editing.id,
                          patch: { stage: v, last_shown_at: new Date().toISOString() },
                        });
                        setEditing({ ...editing, stage: v });
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STAGES.map((s) => (
                          <SelectItem key={s.key} value={s.key}>
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Region</Label>
                  <Select
                    value={editing.region ?? "__unset"}
                    onValueChange={(v) => {
                      const region = v === "__unset" ? null : v;
                      update.mutate({ id: editing.id, patch: { region } });
                      setEditing({ ...editing, region });
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Not set" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__unset">Not set</SelectItem>
                      {HIRING_REGIONS.map((r) => (
                        <SelectItem key={r} value={r}>
                          {r}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <FormAnswers applicant={editing} />
                <div className="space-y-1.5">
                  <Label className="text-xs">Recruiter notes</Label>
                  <Textarea
                    rows={4}
                    defaultValue={editing.notes ?? ""}
                    onBlur={(e) => {
                      if (e.target.value !== (editing.notes ?? ""))
                        update.mutate({ id: editing.id, patch: { notes: e.target.value } });
                    }}
                  />
                </div>
                <div className="flex justify-between pt-2">
                  <Button variant="destructive" size="sm" onClick={() => remove.mutate(editing.id)}>
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
                    Close
                  </Button>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>

        <ConnectFormSheet open={connectOpen} onOpenChange={setConnectOpen} orgId={orgId} />
      </div>
    </>
  );
}

function ApplicantForm({
  onSubmit,
  pending,
}: {
  onSubmit: (f: FormData) => void;
  pending: boolean;
}) {
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(new FormData(e.currentTarget));
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Full name</Label>
          <Input name="full_name" required />
        </div>
        <div className="space-y-1.5">
          <Label>Email</Label>
          <Input name="email" type="email" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Phone</Label>
          <Input name="phone" />
        </div>
        <div className="space-y-1.5">
          <Label>Role applied for</Label>
          <Select name="role_applied" defaultValue="setter">
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLES.map((r) => (
                <SelectItem key={r} value={r}>
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label>Region</Label>
          <Select name="region">
            <SelectTrigger>
              <SelectValue placeholder="Where is the candidate based?" />
            </SelectTrigger>
            <SelectContent>
              {HIRING_REGIONS.map((r) => (
                <SelectItem key={r} value={r}>
                  {r}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <Label>Years experience</Label>
          <Input name="years_experience" type="number" step="0.5" min={0} />
        </div>
        <div className="space-y-1.5">
          <Label>Niche / vertical</Label>
          <Input name="niche" placeholder="coaching, agency…" />
        </div>
        <div className="space-y-1.5">
          <Label>Source</Label>
          <Input name="source" placeholder="LinkedIn / referral…" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label className="flex items-center gap-1.5">
            <Link2 className="h-3 w-3" /> Portfolio link
          </Label>
          <Input name="portfolio_url" type="url" placeholder="https://…" />
        </div>
        <div className="space-y-1.5">
          <Label className="flex items-center gap-1.5">
            <Headphones className="h-3 w-3" /> Audio application link
          </Label>
          <Input name="audio_url" type="url" placeholder="https://…" />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label>Notes (perf signals, availability)</Label>
        <Textarea name="notes" rows={3} />
      </div>
      <ResumeDropzone />
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Scoring…" : "Add & auto-score"}
      </Button>
    </form>
  );
}

/** Dashed-border resume dropzone — a real `<input type="file" name="resume">` styled
 * as a drop target, uploaded to the `applicant-resumes` Storage bucket on submit
 * (see the `create` mutation above) via the same client-upload pattern the app
 * already uses for daily-win proof photos (`daily-win.tsx`). */
function ResumeDropzone() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  return (
    <div className="space-y-1.5">
      <Label className="flex items-center gap-1.5">
        <Upload className="h-3 w-3" /> Resume
      </Label>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const file = e.dataTransfer.files?.[0];
          if (file && inputRef.current) {
            inputRef.current.files = e.dataTransfer.files;
            setFileName(file.name);
          }
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed px-3 py-4 text-center transition-colors",
          dragOver ? "border-primary bg-primary/5" : "border-border/70 hover:border-border",
        )}
      >
        <Upload className="h-4 w-4 text-muted-foreground" />
        <span className="text-2xs text-muted-foreground">
          {fileName ?? "Drop a resume here, or click to browse (PDF, DOC)"}
        </span>
        <input
          ref={inputRef}
          type="file"
          name="resume"
          accept=".pdf,.doc,.docx"
          className="hidden"
          onChange={(e) => setFileName(e.target.files?.[0]?.name ?? null)}
        />
      </label>
    </div>
  );
}

/** Pick a question from the form, then one of the answers people gave. */
function AnswerFilter({
  questions,
  applicants,
  onAdd,
}: {
  questions: string[];
  applicants: Applicant[];
  onAdd: (f: { q: string; v: string }) => void;
}) {
  const [q, setQ] = useState("");
  const answers = useMemo(() => (q ? answersTo(applicants, q).slice(0, 50) : []), [q, applicants]);
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-3xs font-semibold uppercase tracking-wide text-muted-foreground">
        Answer
      </span>
      <Select value={q} onValueChange={setQ}>
        <SelectTrigger className="h-7 w-52 text-xs" aria-label="Question to filter on">
          <SelectValue placeholder="Pick a question…" />
        </SelectTrigger>
        <SelectContent className="max-w-[420px]">
          {questions.map((x) => (
            <SelectItem key={x} value={x}>
              <span className="line-clamp-1">{x}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {q && (
        <Select
          value=""
          onValueChange={(v) => {
            onAdd({ q, v });
            setQ("");
          }}
        >
          <SelectTrigger className="h-7 w-44 text-xs" aria-label="Answer to keep">
            <SelectValue placeholder="…equals" />
          </SelectTrigger>
          <SelectContent className="max-w-[420px]">
            {answers.map((v) => (
              <SelectItem key={v} value={v}>
                <span className="line-clamp-1">{v}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/** Every answer from the applicant's form, question by question. */
function FormAnswers({ applicant }: { applicant: Applicant }) {
  const entries = Object.entries(applicant.responses ?? {}).filter(
    ([q, v]) => !q.startsWith("_") && v != null && String(v).trim(),
  );
  if (!entries.length) return null;
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">Form answers</Label>
      <dl className="divide-y divide-border rounded-md border border-border text-xs">
        {entries.map(([q, v]) => (
          <div key={q} className="space-y-0.5 px-3 py-2">
            <dt className="text-muted-foreground">{q}</dt>
            <dd className="whitespace-pre-wrap break-words">
              {Array.isArray(v) ? v.join(", ") : String(v)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const appsScript = (
  url: string,
) => `// Ascend OS — send each Google Form response to the Hiring pipeline.
// In the form: ⋮ menu → Apps Script. Paste this, save, then run
// "install" once and allow the permissions it asks for.
const ENDPOINT = "${url}";

function onFormSubmit(e) {
  const responses = {};
  e.response.getItemResponses().forEach(function (r) {
    responses[r.getItem().getTitle()] = r.getResponse();
  });
  const email = e.response.getRespondentEmail();
  if (email) responses["Email"] = email;
  UrlFetchApp.fetch(ENDPOINT, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({
      source: "google_form",
      submission_id: e.response.getId(),
      responses: responses,
    }),
    muteHttpExceptions: true,
  });
}

function install() {
  ScriptApp.newTrigger("onFormSubmit").forForm(FormApp.getActiveForm()).onFormSubmit().create();
}
`;

function ConnectFormSheet({
  open,
  onOpenChange,
  orgId,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orgId: string | undefined;
}) {
  const { devBypass } = useAuth();
  const getToken = useServerFn(getHiringFormTokenFn);
  const qc = useQueryClient();
  const token = useQuery({
    queryKey: ["hiring-form-token", orgId, devBypass],
    enabled: open && (devBypass || !!orgId),
    queryFn: async () =>
      devBypass ? { token: "0".repeat(48) } : getToken({ data: { orgId: orgId! } }),
  });
  const rotate = useMutation({
    mutationFn: () => getToken({ data: { orgId: orgId!, rotate: true } }),
    onSuccess: (r) => {
      qc.setQueryData(["hiring-form-token", orgId, devBypass], r);
      toast.success("New link made — update it in your form. The old one no longer works.");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't make a new link"),
  });
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const url = token.data ? `${origin}/api/public/hiring-form?token=${token.data.token}` : "";
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Couldn't copy — select it and copy by hand.");
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>Connect a hiring form</SheetTitle>
        </SheetHeader>
        <div className="mt-4 space-y-6 text-sm">
          <p className="text-muted-foreground">
            Each submission becomes an applicant in “Applied”, with every answer saved under its
            question so you can filter on it. Name, email, phone, role (closer / setter / dialer)
            and a Loom link are picked up from questions that ask for them.
          </p>
          {token.isError ? (
            <p className="text-destructive">
              {token.error instanceof Error ? token.error.message : "Couldn't load the link."}
            </p>
          ) : (
            <div className="space-y-2">
              <Label className="text-xs">Your form's private link</Label>
              <div className="flex gap-2">
                <Input readOnly value={url} className="font-mono text-2xs" />
                <Button variant="outline" onClick={() => copy(url, "Link")} disabled={!url}>
                  Copy
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Anyone with this link can add applicants, so keep it inside your form settings.{" "}
                <button
                  type="button"
                  className="underline hover:text-foreground"
                  disabled={rotate.isPending || devBypass}
                  onClick={() => {
                    if (confirm("Make a new link? The current one stops working.")) rotate.mutate();
                  }}
                >
                  Make a new link
                </button>
              </p>
            </div>
          )}

          <Tabs defaultValue="typeform">
            <TabsList>
              <TabsTrigger value="typeform">Typeform</TabsTrigger>
              <TabsTrigger value="google">Google Forms</TabsTrigger>
            </TabsList>
            <TabsContent value="typeform" className="space-y-2 pt-2">
              <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                <li>Open the hiring form in Typeform → Connect → Webhooks.</li>
                <li>Add a webhook and paste the link above as the endpoint.</li>
                <li>Turn the webhook on, then send a test submission.</li>
              </ol>
              <p className="text-xs text-muted-foreground">
                Typeform resends a submission if it doesn't hear back; duplicates are ignored.
              </p>
            </TabsContent>
            <TabsContent value="google" className="space-y-2 pt-2">
              <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                <li>Open the form in edit mode → ⋮ menu → Apps Script.</li>
                <li>Replace what's there with the script below and save.</li>
                <li>
                  Pick <code>install</code> in the function menu and press Run once; allow the
                  permissions.
                </li>
                <li>Submit a test response.</li>
              </ol>
              <div className="relative">
                <pre className="max-h-64 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-3xs leading-relaxed">
                  {appsScript(url || "<your private link>")}
                </pre>
                <Button
                  size="sm"
                  variant="outline"
                  className="absolute right-2 top-2 h-7"
                  disabled={!url}
                  onClick={() => copy(appsScript(url), "Script")}
                >
                  Copy script
                </Button>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Dev preview only: applicants as a connected form would deliver them. */
function sampleApplicants(): Applicant[] {
  const rows: [string, string, string, string, string, string][] = [
    ["Maya Chen", "closer", "Europe", "4 years", "Full-time", "Yes — $40k/mo last quarter"],
    ["Leo Park", "setter", "North America", "1 year", "Part-time", "No"],
    ["Ana Ruiz", "closer", "Latin America", "6 years", "Full-time", "Yes — $65k/mo"],
    ["Sam Okafor", "dialer", "Africa", "2 years", "Full-time", "No"],
    ["Priya Nair", "closer", "Asia", "3 years", "Part-time", "Yes — $22k/mo"],
  ];
  return rows.map(([name, role, region, yrs, hours, closed], i) => ({
    id: `sample-${i}`,
    full_name: name,
    email: `${name.split(" ")[0].toLowerCase()}@example.com`,
    phone: null,
    role_applied: role,
    stage: i === 2 ? "interview_worthy" : "applied",
    ai_score: null,
    ai_reasoning: null,
    source: "google_form",
    years_experience: parseInt(yrs),
    niche: null,
    notes: null,
    region,
    last_shown_at: null,
    applied_at: new Date(Date.now() - i * 2 * 86400e3).toISOString(),
    loom_url: i % 2 ? null : "https://www.loom.com/share/example",
    responses: {
      "Full name": name,
      "Which role are you applying for?": role.charAt(0).toUpperCase() + role.slice(1),
      "Years of sales experience": yrs,
      "Full-time or part-time?": hours,
      "Have you closed high-ticket offers before?": closed,
      "Where are you based?": region,
    },
  }));
}
