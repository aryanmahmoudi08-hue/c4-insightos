import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/use-auth";
import {
  resetOnboardingQuestionsFn,
  saveOnboardingQuestionsFn,
} from "@/lib/onboarding-form.functions";
import type { OnboardingQuestion, Signal } from "@/lib/onboarding-questions";

const SIGNALS: { value: Signal; label: string; on: string }[] = [
  {
    value: "bottleneck",
    label: "Bottleneck",
    on: "border-destructive/50 bg-destructive/15 text-destructive",
  },
  {
    value: "double_down",
    label: "Double down",
    on: "border-success/50 bg-success/15 text-success",
  },
  { value: null, label: "None", on: "border-border bg-muted text-foreground" },
];

/**
 * The workspace's onboarding questions: mark each red (a bottleneck that
 * nearly stopped the sale), green (what worked, to double down on) or
 * neither; reword, reorder, hide, remove or add questions.
 */
export function OnboardingQuestionsSheet({
  open,
  onOpenChange,
  orgId,
  questions,
  isCustom,
  canEdit,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orgId: string | undefined;
  questions: OnboardingQuestion[];
  /** False while the workspace is still on the built-in questions. */
  isCustom: boolean;
  canEdit: boolean;
}) {
  const { devBypass } = useAuth();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<OnboardingQuestion[]>(questions);
  const [newQ, setNewQ] = useState("");
  // Start from the saved list each time the sheet opens — not on every
  // refetch, which would wipe edits in progress.
  useEffect(() => {
    if (open) setDraft(questions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const saveFn = useServerFn(saveOnboardingQuestionsFn);
  const resetFn = useServerFn(resetOnboardingQuestionsFn);
  const done = (msg: string) => {
    toast.success(msg);
    qc.invalidateQueries({ queryKey: ["onboarding-form"] });
    onOpenChange(false);
  };
  const save = useMutation({
    mutationFn: () => saveFn({ data: { orgId: orgId!, questions: draft } }),
    onSuccess: () => done("Questions saved"),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't save"),
  });
  const reset = useMutation({
    mutationFn: () => resetFn({ data: { orgId: orgId! } }),
    onSuccess: () => done("Back to the built-in questions"),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't reset"),
  });

  const patch = (i: number, p: Partial<OnboardingQuestion>) =>
    setDraft((d) => d.map((q, j) => (j === i ? { ...q, ...p } : q)));
  const move = (i: number, by: -1 | 1) =>
    setDraft((d) => {
      const j = i + by;
      if (j < 0 || j >= d.length) return d;
      const next = [...d];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const addQuestion = () => {
    const text = newQ.trim();
    if (!text) return;
    if (draft.some((q) => q.key === text)) {
      toast.error("That question is already in the list.");
      return;
    }
    setDraft((d) => [...d, { key: text, label: text, signal: null, type: "long" }]);
    setNewQ("");
  };

  const red = draft.filter((q) => !q.hidden && q.signal === "bottleneck").length;
  const green = draft.filter((q) => !q.hidden && q.signal === "double_down").length;
  const locked = !canEdit || devBypass;
  const busy = save.isPending || reset.isPending;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Onboarding questions &amp; tags</SheetTitle>
        </SheetHeader>
        <p className="mt-1 text-xs text-muted-foreground">
          <span className="font-medium text-destructive">Bottleneck</span> questions are what nearly
          stopped the sale; <span className="font-medium text-success">double down</span> questions
          are what worked. AI insights read only these. {red} red · {green} green
          {isCustom ? "" : " · using the built-in questions"}
          {locked && !devBypass ? " · only managers can change these" : ""}
        </p>

        <div className="-mx-6 mt-3 flex-1 divide-y divide-border overflow-y-auto border-y border-border px-6">
          {draft.map((q, i) => (
            <div key={q.key} className={`space-y-2 py-3 ${q.hidden ? "opacity-50" : ""}`}>
              <div className="flex items-start gap-2">
                <div className="flex shrink-0 flex-col">
                  <button
                    type="button"
                    aria-label="Move up"
                    disabled={locked || i === 0}
                    onClick={() => move(i, -1)}
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Move down"
                    disabled={locked || i === draft.length - 1}
                    onClick={() => move(i, 1)}
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <Input
                    value={q.label}
                    disabled={locked}
                    maxLength={300}
                    onChange={(e) => patch(i, { label: e.target.value })}
                    className="h-8 text-sm"
                    aria-label="Question"
                  />
                  <div className="text-3xs text-muted-foreground">
                    {q.fromForm ? "From your form" : q.section ? "Built in" : "Added here"}
                    {q.label !== q.key && q.fromForm ? ` · asked as “${q.key}”` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={q.hidden ? "Show question" : "Hide question"}
                  title={q.hidden ? "Hidden — click to show" : "Hide"}
                  disabled={locked}
                  onClick={() => patch(i, { hidden: !q.hidden })}
                  className="mt-1 rounded p-1 text-muted-foreground hover:bg-muted disabled:opacity-30"
                >
                  {q.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  aria-label="Remove question"
                  title="Remove (answers already given stay on each intake)"
                  disabled={locked || draft.length === 1}
                  onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}
                  className="mt-1 rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive disabled:opacity-30"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div
                role="radiogroup"
                aria-label={`Tag for ${q.label}`}
                className="ml-7 flex flex-wrap gap-1.5"
              >
                {SIGNALS.map((s) => {
                  const active = (q.signal ?? null) === s.value;
                  return (
                    <button
                      key={s.label}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={locked}
                      onClick={() => patch(i, { signal: s.value })}
                      className={`rounded-md border px-2.5 py-1 text-2xs font-medium transition-colors disabled:cursor-not-allowed ${
                        active
                          ? s.on
                          : "border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {!locked && (
          <div className="space-y-3 pt-3">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                addQuestion();
              }}
            >
              <Input
                value={newQ}
                onChange={(e) => setNewQ(e.target.value)}
                placeholder="Write your own question…"
                maxLength={300}
                className="h-9"
              />
              <Button type="submit" variant="outline" disabled={!newQ.trim()}>
                <Plus className="h-4 w-4" /> Add
              </Button>
            </form>
            <div className="flex items-center justify-between gap-2">
              {isCustom ? (
                <button
                  type="button"
                  className="text-xs text-muted-foreground underline hover:text-foreground"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Go back to the built-in questions and tags? Intakes and their answers are kept.",
                      )
                    )
                      reset.mutate();
                  }}
                >
                  Reset to built-in questions
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
                  Cancel
                </Button>
                <Button onClick={() => save.mutate()} disabled={busy || !orgId}>
                  {save.isPending ? "Saving…" : "Save"}
                </Button>
              </div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
