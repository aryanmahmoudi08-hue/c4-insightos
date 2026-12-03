import { createFileRoute } from "@tanstack/react-router";
import { FeatureOff, useFeatureReady } from "@/hooks/use-server-features";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { useDemoMode } from "@/hooks/use-demo-mode";
import {
  mockClients,
  mockIntakeInsights,
  mockOnboardingResponses,
  withMockDelay,
} from "@/lib/dev-mock-data";
import { TopBar } from "@/components/app-sidebar";
import { StatCard } from "@/components/stat-card";
import { useState, useMemo } from "react";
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
  Brain,
  MessageSquareQuote,
  Sparkles,
  Cloud,
  Pencil,
  Save,
  Search,
  TrendingDown,
  TrendingUp,
  Wand2,
  Loader2,
  ListChecks,
  Link2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { analyzeIntake, analyzeIntakesAggregate } from "@/lib/intake-insights.functions";
import {
  MECHANISM_KEYS,
  MECHANISMS,
  emptyWeights,
  type MechanismWeights,
} from "@/lib/content-mechanisms";
import {
  activeQuestions,
  answeredCount,
  isMetaKey,
  mechanismSignalsFor,
  otherAnswers,
  SECTION_META,
  type OnboardingQuestion,
  type Section,
  type Signal,
} from "@/lib/onboarding-questions";
import { ConnectOnboardingFormSheet } from "@/components/onboarding/connect-onboarding-form";
import { OnboardingQuestionsSheet } from "@/components/onboarding/onboarding-questions-sheet";
import { useRole } from "@/hooks/use-role";
import { BentoGrid, BentoCell } from "@/components/bento-grid";

type AggPreset = "today" | "3d" | "7d" | "30d" | "mtd" | "all" | "custom";
const AGG_PRESETS: [AggPreset, string, string][] = [
  ["today", "Today", "Today"],
  ["3d", "3d", "Last 3 days"],
  ["7d", "7d", "Last 7 days"],
  ["30d", "30d", "Last 30 days"],
  ["mtd", "MTD", "Month to date"],
  ["all", "All", "All time"],
  ["custom", "Custom", "Custom"],
];
export const Route = createFileRoute("/_authenticated/onboarding")({ component: Onboarding });

const STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "but",
  "if",
  "of",
  "to",
  "in",
  "on",
  "at",
  "for",
  "with",
  "by",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "this",
  "that",
  "these",
  "those",
  "i",
  "you",
  "we",
  "they",
  "he",
  "she",
  "it",
  "my",
  "our",
  "your",
  "their",
  "his",
  "her",
  "its",
  "me",
  "us",
  "them",
  "do",
  "does",
  "did",
  "have",
  "has",
  "had",
  "will",
  "would",
  "could",
  "should",
  "may",
  "might",
  "can",
  "not",
  "no",
  "yes",
  "so",
  "up",
  "out",
  "about",
  "into",
  "over",
  "than",
  "then",
  "just",
  "like",
  "get",
  "got",
  "make",
  "made",
  "go",
  "going",
  "want",
  "need",
  "know",
  "think",
  "really",
  "very",
  "much",
  "more",
  "most",
  "some",
  "any",
  "all",
  "one",
  "two",
  "also",
  "because",
  "when",
  "while",
  "what",
  "why",
  "how",
  "where",
  "which",
  "who",
  "whom",
  "there",
  "here",
  "still",
  "even",
  "ever",
  "never",
  "yet",
  "now",
  "only",
  "own",
  "off",
  "down",
  "through",
  "after",
  "before",
  "again",
  "too",
  "other",
  "each",
  "such",
  "both",
  "few",
  "many",
]);
function topPhrases(texts: string[], n = 2, limit = 20): { phrase: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const t of texts) {
    if (!t) continue;
    const words = t
      .toLowerCase()
      .replace(/[^a-z0-9\s']/g, " ")
      .split(/\s+/)
      .filter(Boolean);
    for (let i = 0; i <= words.length - n; i++) {
      const slice = words.slice(i, i + n);
      if (slice.some((w) => STOPWORDS.has(w) || w.length < 3)) continue;
      const phrase = slice.join(" ");
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .filter(([, c]) => c >= 2)
    .map(([phrase, count]) => ({ phrase, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

const signalClass = (s: Signal) =>
  s === "bottleneck"
    ? "border-l-2 border-l-destructive pl-3"
    : s === "double_down"
      ? "border-l-2 border-l-success pl-3"
      : "";
const signalBadge = (s: Signal) =>
  s === "bottleneck" ? (
    <span className="inline-flex items-center gap-1 rounded bg-destructive/10 text-destructive px-1.5 py-0.5 text-4xs font-semibold uppercase tracking-wider">
      <TrendingDown className="h-2.5 w-2.5" />
      Bottleneck
    </span>
  ) : s === "double_down" ? (
    <span className="inline-flex items-center gap-1 rounded bg-success/10 text-success px-1.5 py-0.5 text-4xs font-semibold uppercase tracking-wider">
      <TrendingUp className="h-2.5 w-2.5" />
      Double down
    </span>
  ) : null;

/** How a question is answered by hand: a choice list only when it has options. */
const fieldKind = (q: OnboardingQuestion) =>
  q.type === "choice" && q.options?.length ? "choice" : q.type === "short" ? "short" : "long";

type QuestionGroup = { key: string; label: string; hint: string; questions: OnboardingQuestion[] };

/** Visible questions in display order: the built-in sections first, then
 *  everything else (a connected form's questions, ones added by hand). */
function groupQuestions(questions: OnboardingQuestion[], fromForm: boolean): QuestionGroup[] {
  const visible = questions.filter((q) => !q.hidden);
  const groups: QuestionGroup[] = (["sales", "fulfillment", "logistics"] as Section[]).map(
    (sec) => ({
      key: sec,
      label: SECTION_META[sec].label,
      hint: SECTION_META[sec].hint,
      questions: visible.filter((q) => q.section === sec),
    }),
  );
  groups.push({
    key: "other",
    label: fromForm ? "Your form's questions" : "Your questions",
    hint: fromForm ? "Pulled in from your connected form" : "Added on this page",
    questions: visible.filter((q) => !q.section),
  });
  return groups.filter((g) => g.questions.length > 0);
}

function Onboarding() {
  const { data: org } = useCurrentOrg();
  const orgId = org?.org_id;
  const { devBypass } = useAuth();
  const { demoMode } = useDemoMode();
  // `devBypass` is compiled out of the production build, so Mock Data was
  // the only switch that could reach these fixtures on the deployed app —
  // and it never did. Same amendment as Webinar/VSL Analytics; see the note
  // in use-demo-mode.tsx.
  const demo = devBypass || demoMode;
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [insightsByResp, setInsightsByResp] = useState<
    Record<
      string,
      {
        bottlenecks: { title: string; body: string; recommendation: string }[];
        double_down: { title: string; body: string; recommendation: string }[];
      }
    >
  >({});
  const [aggInsights, setAggInsights] = useState<{
    bottlenecks: { title: string; body: string; recommendation: string }[];
    double_down: { title: string; body: string; recommendation: string }[];
    sampleSize?: number;
  } | null>(null);
  const today = () => new Date().toISOString().slice(0, 10);
  const daysAgo = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d.toISOString().slice(0, 10);
  };
  const mtdFrom = () => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
  };
  const [aggPreset, setAggPreset] = useState<AggPreset>("30d");
  const [aggFrom, setAggFrom] = useState<string>(daysAgo(29));
  const [aggTo, setAggTo] = useState<string>(today());
  const computeRange = (p: AggPreset): { from: string; to: string; label: string } => {
    if (p === "today") return { from: today(), to: today(), label: "Today" };
    if (p === "3d") return { from: daysAgo(2), to: today(), label: "Last 3d" };
    if (p === "7d") return { from: daysAgo(6), to: today(), label: "Last 7d" };
    if (p === "30d") return { from: daysAgo(29), to: today(), label: "Last 30d" };
    if (p === "mtd") return { from: mtdFrom(), to: today(), label: "MTD" };
    if (p === "all") return { from: "2000-01-01", to: today(), label: "All time" };
    return { from: aggFrom, to: aggTo, label: "Custom" };
  };
  const setPreset = (p: AggPreset) => {
    setAggPreset(p);
    if (p !== "custom") {
      const r = computeRange(p);
      setAggFrom(r.from);
      setAggTo(r.to);
    }
    // Analysis was generated for the previous window — don't keep showing it
    // labeled under a range it no longer corresponds to.
    setAggInsights(null);
  };
  const activeRange = computeRange(aggPreset);
  const analyzeFn = useServerFn(analyzeIntake);
  const aggregateFn = useServerFn(analyzeIntakesAggregate);
  const aiReady = useFeatureReady("ai");
  const analyzeMut = useMutation({
    mutationFn: (id: string) =>
      demo ? withMockDelay(mockIntakeInsights()) : analyzeFn({ data: { responseId: id } }),
    onSuccess: (res, id) => {
      setInsightsByResp((m) => ({ ...m, [id]: res }));
      toast.success("AI insights ready");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });
  const aggregateMut = useMutation({
    mutationFn: () =>
      demo
        ? withMockDelay(mockIntakeInsights())
        : aggregateFn({ data: { from: activeRange.from, to: activeRange.to } }),
    onSuccess: (res) => {
      setAggInsights(res);
      toast.success(`Analyzed ${res.sampleSize ?? 0} intakes`);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const { data: responses } = useQuery({
    queryKey: ["onboarding", orgId, demo],
    enabled: demo || !!orgId,
    queryFn: async () => {
      if (demo) return mockOnboardingResponses();
      const { data, error } = await supabase
        .from("onboarding_responses")
        .select(
          "id, responses, mechanism_signals, submitted_at, created_at, share_token, clients(full_name, offer_name)",
        )
        .eq("org_id", orgId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  const { canManage } = useRole();
  const [connectOpen, setConnectOpen] = useState(false);
  const [questionsOpen, setQuestionsOpen] = useState(false);
  // The workspace's own question list and tags; the built-in intake until it
  // has one (no row). onboarding_form isn't in the generated types yet.
  const { data: form } = useQuery({
    queryKey: ["onboarding-form", orgId, demo],
    enabled: demo || !!orgId,
    queryFn: async () => {
      if (demo)
        return { questions: activeQuestions(null), isCustom: false, source: null, at: null };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data, error } = await (supabase as any)
        .from("onboarding_form")
        .select("questions, source, last_received_at")
        .eq("org_id", orgId!)
        .maybeSingle();
      if (error) throw error;
      return {
        questions: activeQuestions(data?.questions ?? null),
        isCustom: !!data,
        source: (data?.source as string | null) ?? null,
        at: (data?.last_received_at as string | null) ?? null,
      };
    },
  });
  const questions = useMemo(() => form?.questions ?? activeQuestions(null), [form]);
  const groups = useMemo(() => groupQuestions(questions, !!form?.source), [questions, form]);
  const visibleQuestions = useMemo(() => groups.flatMap((g) => g.questions), [groups]);

  // Phrase themes: the built-in groups for whichever of their questions this
  // workspace still asks, plus — once it has its own question list — its
  // red and green questions the built-in groups don't already cover.
  const themeGroups = useMemo(() => {
    const asked = new Set(visibleQuestions.map((q) => q.key));
    const builtIn = THEME_GROUPS.map((g) => ({
      ...g,
      keys: g.keys.filter((k) => asked.has(k)) as string[],
    })).filter((g) => g.keys.length > 0);
    const grouped = new Set(builtIn.flatMap((g) => g.keys));
    const tagged = (signal: Signal) =>
      visibleQuestions.filter((q) => q.signal === signal && !grouped.has(q.key)).map((q) => q.key);
    const own = [
      {
        label: "Bottleneck answers",
        keys: tagged("bottleneck"),
        icon: TrendingDown,
        hint: "Repeated phrases in your red questions — what nearly stopped the sale",
      },
      {
        label: "Double-down answers",
        keys: tagged("double_down"),
        icon: TrendingUp,
        hint: "Repeated phrases in your green questions — what worked",
      },
    ].filter((g) => g.keys.length > 0);
    return form?.isCustom ? [...builtIn, ...own] : builtIn;
  }, [visibleQuestions, form]);

  const removeResp = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("onboarding_responses")
        .delete()
        .eq("id", id)
        .eq("org_id", orgId!);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Intake deleted");
      setSelected(null);
      qc.invalidateQueries({ queryKey: ["onboarding"] });
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't delete"),
  });

  const { data: clients } = useQuery({
    queryKey: ["clients-pick", orgId, demo],
    enabled: (demo || !!orgId) && open,
    queryFn: async () => {
      if (demo) return mockClients().map((c) => ({ id: c.id, full_name: c.full_name }));
      const { data } = await supabase.from("clients").select("id, full_name").eq("org_id", orgId!);
      return data ?? [];
    },
  });

  const create = useMutation({
    mutationFn: async (f: FormData) => {
      const answers: Record<string, string> = {};
      visibleQuestions.forEach((q) => {
        answers[q.key] = String(f.get(q.key) || "");
      });
      const client_id = (f.get("client_id") as string) || null;
      const { error } = await supabase.from("onboarding_responses").insert({
        org_id: orgId!,
        client_id,
        responses: answers,
        mechanism_signals: mechanismSignalsFor(answers),
        submitted_at: new Date().toISOString(),
      });
      if (error) throw error;
      // Fire event for content team
      await supabase.from("events").insert({
        org_id: orgId!,
        event_type: "onboarding.submitted",
        subject_type: "onboarding_response",
        payload: { answers, client_id },
      });
    },
    onSuccess: () => {
      toast.success("Onboarding captured · content team alerted");
      qc.invalidateQueries({ queryKey: ["onboarding"] });
      setOpen(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const updateResp = useMutation({
    mutationFn: async ({ id, answers }: { id: string; answers: Record<string, string> }) => {
      const { error } = await supabase
        .from("onboarding_responses")
        .update({ responses: answers, mechanism_signals: mechanismSignalsFor(answers) })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Intake updated");
      qc.invalidateQueries({ queryKey: ["onboarding"] });
      setEditMode(false);
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Failed"),
  });

  const total = responses?.length ?? 0;
  const submitted = responses?.filter((r) => r.submitted_at).length ?? 0;
  const answeredTotal = (responses ?? [])
    .filter((r) => r.submitted_at)
    .reduce((n, r) => n + answeredCount(r.responses as Record<string, unknown>), 0);

  const mechanismTagCounts = useMemo(() => {
    const counts: MechanismWeights = emptyWeights();
    let untagged = 0;
    for (const r of responses ?? []) {
      const w = (r.mechanism_signals ?? {}) as Partial<MechanismWeights>;
      let top: (typeof MECHANISM_KEYS)[number] | null = null;
      let topVal = 0;
      for (const k of MECHANISM_KEYS) {
        const v = Number(w[k] ?? 0);
        if (v > topVal) {
          topVal = v;
          top = k;
        }
      }
      if (top) counts[top] += 1;
      else untagged += 1;
    }
    return { counts, untagged };
  }, [responses]);

  return (
    <>
      <TopBar
        title="Mentee Onboarding"
        subtitle="Deep intake — pain, beliefs, identity shifts feeding the content engine"
      />
      <div className="p-6 space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Total -> Submitted reads as a simple 2-stage completion funnel. Pending's
              amber and the answered-questions tile's neutral white are already correct
              as-is (a waiting-state cue and a plain derived count, not funnel miscolors). */}
          <StatCard
            label="Total intakes"
            value={total}
            icon={<Brain className="h-4 w-4" />}
            spectrum="cold"
            emphasis="subtle"
          />
          <StatCard label="Submitted" value={submitted} spectrum="hot" emphasis="subtle" />
          <StatCard label="Pending" value={total - submitted} accent="warning" />
          {/* Remediation (metric-dictionary audit, Task 8): this was labeled
              "Insight signals" with a Sparkles icon, implying an AI-derived
              insight count — it's a plain answered-question tally (it used
              to be submitted × question count, which assumed every question
              was answered; now it counts the answers actually given). Real AI insights exist
              (analyzeIntake/analyzeIntakesAggregate below), but only once a
              user explicitly runs them — there's no persisted count to show
              here without either auto-triggering AI on every page load or
              inventing a number. Relabeled to describe what's actually
              counted rather than implying it's AI output. */}
          <StatCard
            label="Answered questions"
            value={answeredTotal}
            icon={<ListChecks className="h-4 w-4" />}
            accent="primary"
          />
        </div>

        {/* Page hero (B1) — mechanism tags are categorical (4 equal content types),
            so they stay neutral/uncolored rather than borrowing spectrum
            decoratively; only the container gets the depth treatment. */}
        <BentoGrid cols={2} rowHeight="9.5rem">
          <BentoCell span="hero">
            <div className="hover-lift relative flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-card p-5">
              <div className="glass-highlight pointer-events-none absolute inset-0 rounded-2xl" />
              <div className="relative flex items-center gap-2 text-3xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <Brain className="h-3.5 w-3.5" /> Mechanism Signal Tags
              </div>
              <div className="relative mt-1 text-2xs text-muted-foreground">
                Every submission's "first touchpoint" / "decision to join" / "join sooner" answers
                are scored against the 4 content mechanisms and tagged here — feeds Content Signals'
                mix directly.
              </div>
              <div className="relative mt-3 grid flex-1 grid-cols-2 gap-2 lg:grid-cols-5">
                {MECHANISM_KEYS.map((k) => (
                  <div key={k} className="rounded-md border border-border bg-muted/20 p-2.5">
                    <div className="text-3xs uppercase tracking-wider text-muted-foreground truncate">
                      {MECHANISMS[k].label}
                    </div>
                    <div className="mt-0.5 font-sans text-lg font-semibold tabular-nums">
                      {mechanismTagCounts.counts[k]}
                    </div>
                  </div>
                ))}
                <div className="rounded-md border border-dashed border-border p-2.5">
                  <div className="text-3xs uppercase tracking-wider text-muted-foreground truncate">
                    Untagged
                  </div>
                  <div className="mt-0.5 font-sans text-lg font-semibold tabular-nums text-muted-foreground">
                    {mechanismTagCounts.untagged}
                  </div>
                </div>
              </div>
            </div>
          </BentoCell>
        </BentoGrid>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-muted-foreground">
            {form?.source
              ? `Intakes arrive from your ${form.source === "google_form" ? "Google Form" : "Typeform"}`
              : "Each submission triggers a content-team event with extracted beliefs & pain"}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManage && (
              <Button size="sm" variant="outline" onClick={() => setConnectOpen(true)}>
                <Link2 className="h-4 w-4" />
                {form?.source ? "Form connected" : "Connect form"}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setQuestionsOpen(true)}>
              <SlidersHorizontal className="h-4 w-4" />
              Questions &amp; tags
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="h-4 w-4" />
                  New intake
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Onboarding intake</DialogTitle>
                </DialogHeader>
                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    create.mutate(new FormData(e.currentTarget));
                  }}
                >
                  <div className="space-y-1.5">
                    <Label>Mentee</Label>
                    <Select name="client_id">
                      <SelectTrigger>
                        <SelectValue placeholder="Pick mentee" />
                      </SelectTrigger>
                      <SelectContent>
                        {(clients ?? []).map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.full_name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {groups.map((g) => (
                    <div key={g.key} className="space-y-3 pt-2">
                      <div className="border-t border-border pt-3">
                        <div className="text-2xs font-semibold uppercase tracking-wider text-accent">
                          {g.label}
                        </div>
                        <div className="text-2xs text-muted-foreground">{g.hint}</div>
                      </div>
                      {g.questions.map((q) => {
                        const sig = q.signal ?? null;
                        const kind = fieldKind(q);
                        return (
                          <div key={q.key} className={`space-y-1.5 ${signalClass(sig)}`}>
                            <div className="flex items-center justify-between gap-2">
                              <Label className="text-xs leading-snug">{q.label}</Label>
                              {signalBadge(sig)}
                            </div>
                            {kind === "short" && <Input name={q.key} maxLength={500} />}
                            {kind === "long" && <Textarea name={q.key} rows={3} maxLength={2000} />}
                            {kind === "choice" && (
                              <Select name={q.key}>
                                <SelectTrigger>
                                  <SelectValue placeholder="Select…" />
                                </SelectTrigger>
                                <SelectContent>
                                  {q.options!.map((o) => (
                                    <SelectItem key={o} value={o}>
                                      {o}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  <Button type="submit" className="w-full" disabled={create.isPending}>
                    {create.isPending ? "Saving…" : "Submit intake"}
                  </Button>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>
        <ConnectOnboardingFormSheet
          open={connectOpen}
          onOpenChange={setConnectOpen}
          orgId={orgId}
          lastReceived={form ? { source: form.source, at: form.at } : null}
        />
        <OnboardingQuestionsSheet
          open={questionsOpen}
          onOpenChange={setQuestionsOpen}
          orgId={orgId}
          questions={questions}
          isCustom={!!form?.isCustom}
          canEdit={canManage && !demo}
        />

        {/* Aggregate AI insights — across ALL intakes in selected range */}
        <div className="rounded-lg border-2 border-accent/40 bg-gradient-to-br from-accent/5 to-card p-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Sparkles className="h-4 w-4 text-accent" /> Pattern analysis · ALL mentees
              </div>
              <div className="text-2xs text-muted-foreground">
                Aggregates answers from{" "}
                <span className="font-semibold text-foreground">every intake</span> in the selected
                range. Finds repeating bottlenecks to fix and winning patterns to amplify across
                your mentee base.
              </div>
            </div>
            {aiReady ? (
              <Button
                size="sm"
                disabled={aggregateMut.isPending}
                onClick={() => aggregateMut.mutate()}
              >
                {aggregateMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wand2 className="h-3.5 w-3.5" />
                )}
                {aggInsights ? "Re-analyze" : `Analyze (${activeRange.label})`}
              </Button>
            ) : (
              <FeatureOff feature="ai" />
            )}
          </div>

          {/* Range picker — matches the main dashboard one */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Phones get one dropdown: seven buttons don't fit across. */}
            <Select value={aggPreset} onValueChange={(v) => setPreset(v as AggPreset)}>
              <SelectTrigger className="h-8 w-[8.5rem] text-xs sm:hidden" aria-label="Date range">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AGG_PRESETS.map(([k, , long]) => (
                  <SelectItem key={k} value={k} className="text-xs">
                    {long}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="hidden overflow-hidden rounded-md border border-border bg-card sm:flex">
              {AGG_PRESETS.map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setPreset(k)}
                  className={`px-2.5 py-1 text-xs ${aggPreset === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted/50"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {aggPreset === "custom" && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted-foreground">From</span>
                <Input
                  type="date"
                  value={aggFrom}
                  className="h-7 w-36 text-xs"
                  onChange={(e) => {
                    setAggFrom(e.target.value);
                    setAggInsights(null);
                  }}
                />
                <span className="text-muted-foreground">To</span>
                <Input
                  type="date"
                  value={aggTo}
                  className="h-7 w-36 text-xs"
                  onChange={(e) => {
                    setAggTo(e.target.value);
                    setAggInsights(null);
                  }}
                />
              </div>
            )}
            <span className="hidden text-2xs text-muted-foreground font-sans tabular-nums sm:inline">
              {activeRange.from} → {activeRange.to}
            </span>
          </div>

          {aggInsights &&
            (aggInsights.sampleSize === 0 ? (
              <div className="text-xs text-muted-foreground italic animate-in fade-in-0 duration-300">
                No intakes in this range yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 animate-in fade-in-0 slide-in-from-top-1 duration-300">
                <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-destructive">
                    <TrendingDown className="h-3 w-3" /> Bottlenecks across {aggInsights.sampleSize}{" "}
                    intakes
                  </div>
                  {aggInsights.bottlenecks.length === 0 && (
                    <div className="text-xs text-muted-foreground italic">None surfaced.</div>
                  )}
                  {aggInsights.bottlenecks.map((i, idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="text-xs font-semibold">{i.title}</div>
                      <div className="text-2xs text-muted-foreground leading-relaxed">{i.body}</div>
                      <div className="text-2xs text-destructive">
                        <span className="font-semibold">Fix: </span>
                        {i.recommendation}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="rounded-md border border-success/30 bg-success/5 p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-success">
                    <TrendingUp className="h-3 w-3" /> Double down across {aggInsights.sampleSize}{" "}
                    intakes
                  </div>
                  {aggInsights.double_down.length === 0 && (
                    <div className="text-xs text-muted-foreground italic">None surfaced.</div>
                  )}
                  {aggInsights.double_down.map((i, idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="text-xs font-semibold">{i.title}</div>
                      <div className="text-2xs text-muted-foreground leading-relaxed">{i.body}</div>
                      <div className="text-2xs text-success">
                        <span className="font-semibold">Amplify: </span>
                        {i.recommendation}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
        </div>

        <Tabs defaultValue="intakes">
          <TabsList>
            <TabsTrigger value="intakes">Intakes · {responses?.length ?? 0}</TabsTrigger>
            <TabsTrigger value="themes">
              <Cloud className="h-3.5 w-3.5 mr-1" />
              Themes
            </TabsTrigger>
          </TabsList>

          <TabsContent value="intakes">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="rounded-lg border border-border bg-card overflow-hidden lg:col-span-1">
                <div className="bg-muted/40 px-3 py-2 text-2xs uppercase tracking-wider text-muted-foreground">
                  Recent intakes
                </div>
                <div className="p-2 border-b border-border">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder="Search by mentee or answers…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                </div>
                <div className="divide-y divide-border max-h-[60vh] overflow-y-auto">
                  {(responses ?? [])
                    .filter((r) => {
                      const q = query.trim().toLowerCase();
                      if (!q) return true;
                      const name = (r.clients?.full_name ?? "").toLowerCase();
                      const ans = Object.values((r.responses ?? {}) as Record<string, string>)
                        .join(" ")
                        .toLowerCase();
                      return name.includes(q) || ans.includes(q);
                    })
                    .map((r) => (
                      <button
                        key={r.id}
                        onClick={() => setSelected(r.id)}
                        className={`w-full text-left p-3 hover:bg-muted/30 ${selected === r.id ? "bg-muted/40" : ""}`}
                      >
                        <div className="font-medium text-sm">
                          {r.clients?.full_name ?? "(no mentee linked)"}
                        </div>
                        <div className="text-2xs text-muted-foreground">
                          {new Date(r.created_at).toLocaleString()}
                        </div>
                      </button>
                    ))}
                  {(!responses || responses.length === 0) && (
                    <div className="p-6 text-center text-xs text-muted-foreground">
                      No intakes yet.
                    </div>
                  )}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-card p-4 lg:col-span-2">
                {selected ? (
                  (() => {
                    const r = responses?.find((x) => x.id === selected);
                    if (!r) return null;
                    const ans = (r.responses ?? {}) as Record<string, string>;
                    const draft = editMode ? editDraft : ans;
                    return (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2 text-sm font-semibold">
                            <MessageSquareQuote className="h-4 w-4 text-accent" />{" "}
                            {r.clients?.full_name ?? "Intake"}
                          </div>
                          {editMode ? (
                            <div className="flex gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setEditMode(false)}
                              >
                                Cancel
                              </Button>
                              <Button
                                size="sm"
                                disabled={updateResp.isPending}
                                onClick={() => updateResp.mutate({ id: r.id, answers: editDraft })}
                              >
                                <Save className="h-3.5 w-3.5" /> Save
                              </Button>
                            </div>
                          ) : (
                            <div className="flex gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setQuestionsOpen(true)}
                              >
                                <SlidersHorizontal className="h-3.5 w-3.5" /> Tags
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setEditDraft(ans);
                                  setEditMode(true);
                                }}
                              >
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </Button>
                              {canManage && !demo && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  aria-label="Delete intake"
                                  title="Delete intake"
                                  disabled={removeResp.isPending}
                                  onClick={() => {
                                    if (
                                      confirm(
                                        `Delete this intake${r.clients?.full_name ? ` from ${r.clients.full_name}` : ""}? This can't be undone.`,
                                      )
                                    )
                                      removeResp.mutate(r.id);
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </div>
                          )}
                        </div>

                        {/* AI insights */}
                        <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                              <Sparkles className="h-3.5 w-3.5 text-accent" /> AI insights from this
                              intake
                            </div>
                            {aiReady ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={analyzeMut.isPending}
                                onClick={() => analyzeMut.mutate(r.id)}
                              >
                                {analyzeMut.isPending && analyzeMut.variables === r.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Wand2 className="h-3.5 w-3.5" />
                                )}
                                {insightsByResp[r.id] ? "Re-analyze" : "Analyze"}
                              </Button>
                            ) : (
                              <FeatureOff feature="ai" />
                            )}
                          </div>
                          {insightsByResp[r.id] ? (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 space-y-2">
                                <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-destructive">
                                  <TrendingDown className="h-3 w-3" /> Bottlenecks to fix
                                </div>
                                {insightsByResp[r.id].bottlenecks.length === 0 && (
                                  <div className="text-xs text-muted-foreground italic">
                                    None surfaced.
                                  </div>
                                )}
                                {insightsByResp[r.id].bottlenecks.map((i, idx) => (
                                  <div key={idx} className="space-y-1">
                                    <div className="text-xs font-semibold">{i.title}</div>
                                    <div className="text-2xs text-muted-foreground leading-relaxed">
                                      {i.body}
                                    </div>
                                    <div className="text-2xs text-destructive">
                                      <span className="font-semibold">Fix: </span>
                                      {i.recommendation}
                                    </div>
                                  </div>
                                ))}
                              </div>
                              <div className="rounded-md border border-success/30 bg-success/5 p-3 space-y-2">
                                <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-success">
                                  <TrendingUp className="h-3 w-3" /> Double down on
                                </div>
                                {insightsByResp[r.id].double_down.length === 0 && (
                                  <div className="text-xs text-muted-foreground italic">
                                    None surfaced.
                                  </div>
                                )}
                                {insightsByResp[r.id].double_down.map((i, idx) => (
                                  <div key={idx} className="space-y-1">
                                    <div className="text-xs font-semibold">{i.title}</div>
                                    <div className="text-2xs text-muted-foreground leading-relaxed">
                                      {i.body}
                                    </div>
                                    <div className="text-2xs text-success">
                                      <span className="font-semibold">Amplify: </span>
                                      {i.recommendation}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="text-xs text-muted-foreground">
                              Click <span className="font-semibold">Analyze</span> to extract
                              fixable bottlenecks (red questions) and high-leverage patterns to
                              double down on (green questions) from this mentee's answers.
                            </div>
                          )}
                        </div>

                        {groups.map((g) => (
                          <div key={g.key} className="space-y-2 pt-2">
                            <div className="border-t border-border pt-3">
                              <div className="text-2xs font-semibold uppercase tracking-wider text-accent">
                                {g.label}
                              </div>
                              <div className="text-2xs text-muted-foreground">{g.hint}</div>
                            </div>
                            {g.questions.map((q) => {
                              const sig = q.signal ?? null;
                              const kind = fieldKind(q);
                              return (
                                <div key={q.key} className={`space-y-1 ${signalClass(sig)}`}>
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="text-2xs uppercase tracking-wider text-muted-foreground">
                                      {q.label}
                                    </div>
                                    {signalBadge(sig)}
                                  </div>
                                  {editMode ? (
                                    kind === "long" ? (
                                      <Textarea
                                        rows={3}
                                        value={draft[q.key] ?? ""}
                                        onChange={(e) =>
                                          setEditDraft((d) => ({ ...d, [q.key]: e.target.value }))
                                        }
                                      />
                                    ) : kind === "choice" ? (
                                      <Select
                                        value={draft[q.key] ?? ""}
                                        onValueChange={(v) =>
                                          setEditDraft((d) => ({ ...d, [q.key]: v }))
                                        }
                                      >
                                        <SelectTrigger>
                                          <SelectValue placeholder="Select…" />
                                        </SelectTrigger>
                                        <SelectContent>
                                          {q.options!.map((o) => (
                                            <SelectItem key={o} value={o}>
                                              {o}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    ) : (
                                      <Input
                                        value={draft[q.key] ?? ""}
                                        onChange={(e) =>
                                          setEditDraft((d) => ({ ...d, [q.key]: e.target.value }))
                                        }
                                      />
                                    )
                                  ) : ans[q.key] ? (
                                    <div
                                      className={`rounded p-3 text-sm whitespace-pre-wrap ${sig === "bottleneck" ? "bg-destructive/5" : sig === "double_down" ? "bg-success/5" : "bg-muted/30"}`}
                                    >
                                      {ans[q.key]}
                                    </div>
                                  ) : (
                                    <div className="text-xs text-muted-foreground italic">—</div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ))}
                        {(() => {
                          const extra = otherAnswers(ans, questions);
                          if (!extra.length) return null;
                          return (
                            <div className="space-y-2 pt-2">
                              <div className="border-t border-border pt-3">
                                <div className="text-2xs font-semibold uppercase tracking-wider text-accent">
                                  Other answers
                                </div>
                                <div className="text-2xs text-muted-foreground">
                                  Answers to questions not in your current list
                                </div>
                              </div>
                              {extra.map((x) => (
                                <div key={x.key} className="space-y-1">
                                  <div className="text-2xs uppercase tracking-wider text-muted-foreground">
                                    {x.label}
                                  </div>
                                  <div className="rounded bg-muted/30 p-3 text-sm whitespace-pre-wrap">
                                    {x.value}
                                  </div>
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })()
                ) : (
                  <div className="text-center text-xs text-muted-foreground py-10">
                    Select an intake to view answers
                  </div>
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="themes">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {themeGroups.length === 0 && (
                <div className="rounded-lg border border-border bg-card p-6 text-center text-xs text-muted-foreground md:col-span-2">
                  Tag questions as bottleneck or double down to see themes in their answers.
                </div>
              )}
              {themeGroups.map((group) => {
                const texts = (responses ?? []).flatMap((r) => {
                  const ans = (r.responses ?? {}) as Record<string, string>;
                  return group.keys.map((k) => ans[k]).filter(Boolean);
                });
                const phrases = topPhrases(texts, 2, 15);
                const maxCount = phrases[0]?.count ?? 1;
                return (
                  <div key={group.label} className="rounded-lg border border-border bg-card p-4">
                    <div className="flex items-center gap-2 mb-1">
                      <group.icon className="h-4 w-4 text-accent" />
                      <div className="text-sm font-semibold">{group.label}</div>
                      <span className="text-3xs text-muted-foreground">
                        {texts.length} responses
                      </span>
                    </div>
                    <div className="text-2xs text-muted-foreground mb-3">{group.hint}</div>
                    {phrases.length === 0 ? (
                      <div className="text-xs text-muted-foreground py-6 text-center">
                        Need 2+ intakes with repeated phrases to surface themes.
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {phrases.map((p) => {
                          const scale = 0.75 + 0.5 * (p.count / maxCount);
                          return (
                            <span
                              key={p.phrase}
                              className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2.5 py-1 text-accent"
                              style={{ fontSize: `${scale * 0.85}rem` }}
                            >
                              {p.phrase}
                              <span className="text-3xs font-sans tabular-nums text-muted-foreground">
                                ×{p.count}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

const THEME_GROUPS = [
  {
    label: "Pain points",
    keys: ["current_pain", "tried_before"],
    icon: MessageSquareQuote,
    hint: "What problems mentees say they're trying to solve — feeds hook + offer copy",
  },
  {
    label: "Pivotal moments",
    keys: ["pivotal_moment", "beliefs_shifted"],
    icon: Sparkles,
    hint: "The exact moments + beliefs that converted them — replicate in content",
  },
  {
    label: "Objections that almost killed the sale",
    keys: ["objections_before", "fear"],
    icon: Brain,
    hint: "Pre-emptive content + script targets",
  },
  {
    label: "Desired identity",
    keys: ["desired_identity", "why_us"],
    icon: Cloud,
    hint: "Aspirational language to mirror in long-form + sales",
  },
] as const;
