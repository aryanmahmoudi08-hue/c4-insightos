import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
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
import { cn } from "@/lib/utils";
import { SPECTRUM_CHIP_CLASS, type SpectrumPosition } from "@/lib/spectrum";
import {
  FUNNEL_STAGES,
  IDEA_PLATFORMS,
  OTHER_KEY,
  OTHER_MAX,
  SCRIPT_MODES,
  ideaProblems,
  otherContentType,
  parseContentType,
  type ContentIdeaInput,
  type FunnelStage,
  type ScriptMode,
} from "@/lib/content-ideas";
import { saveContentIdeaFn } from "@/lib/content-pipeline.functions";

const STAGE_SPECTRUM: Record<FunnelStage, SpectrumPosition> = {
  TOF: "cold",
  MOF: "mid",
  BOF: "hot",
};

const EMPTY: ContentIdeaInput = {
  title: "",
  funnel_stage: "TOF",
  content_type: "",
  platform: "reel",
  script_mode: "hook_notes",
  hook: "",
  body: "",
  cta: "",
  scheduled_date: "",
};

/** The fields of an existing piece, as the form edits them. */
export type IdeaDraft = Partial<ContentIdeaInput> & { id?: string };

export function ContentIdeaDialog({
  open,
  initial,
  devBypass,
  onClose,
  onSaved,
}: {
  open: boolean;
  /** An existing piece to edit; omit for a new idea. */
  initial?: IdeaDraft | null;
  devBypass: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<ContentIdeaInput>(EMPTY);
  const [tried, setTried] = useState(false);
  const editingId = initial?.id;

  useEffect(() => {
    if (!open) return;
    setTried(false);
    setForm({
      ...EMPTY,
      ...Object.fromEntries(
        Object.entries(initial ?? {}).filter(([k, v]) => k !== "id" && v != null),
      ),
    } as ContentIdeaInput);
  }, [open, initial]);

  const set = <K extends keyof ContentIdeaInput>(key: K, value: ContentIdeaInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const stage = FUNNEL_STAGES.find((s) => s.key === form.funnel_stage) ?? FUNNEL_STAGES[0];
  const typeParts = parseContentType(form.content_type);
  const chosenType = stage.types.find((t) => t.key === typeParts.key);
  const problems = ideaProblems(form);
  const scripted = form.script_mode === "full_script";

  const saveFn = useServerFn(saveContentIdeaFn);
  const save = useMutation({
    mutationFn: async () => {
      if (devBypass) return { id: "preview" };
      return saveFn({ data: { ...form, ...(editingId ? { id: editingId } : {}) } });
    },
    onSuccess: () => {
      if (devBypass) toast.success("Dev Bypass preview — nothing saved");
      else
        toast.success(
          editingId
            ? "Idea saved"
            : form.scheduled_date
              ? "Idea added to the calendar"
              : "Idea added to Draft",
        );
      onSaved();
      onClose();
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Couldn't save the idea"),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (problems.length === 0) save.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editingId ? "Edit idea" : "New content idea"}</DialogTitle>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="idea-title">Title</Label>
            <Input
              id="idea-title"
              value={form.title}
              onChange={(e) => set("title", e.target.value)}
              placeholder="e.g. Why your resume gets ignored in 6 seconds"
              autoFocus
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Funnel stage</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {FUNNEL_STAGES.map((s) => {
                const on = s.key === form.funnel_stage;
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setForm((f) =>
                        f.funnel_stage === s.key
                          ? f
                          : { ...f, funnel_stage: s.key, content_type: "" },
                      )
                    }
                    className={cn(
                      "rounded-lg border p-3 text-left transition-colors",
                      on
                        ? "border-accent bg-accent/10"
                        : "border-border hover:border-muted-foreground/40",
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block rounded px-1.5 py-0.5 font-mono text-3xs font-semibold",
                        SPECTRUM_CHIP_CLASS[STAGE_SPECTRUM[s.key]],
                      )}
                    >
                      {s.key}
                    </span>
                    <div className="mt-1.5 text-sm font-medium">{s.label}</div>
                    <div className="mt-0.5 text-2xs leading-snug text-muted-foreground">
                      {s.job}
                    </div>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">What kind of {stage.key} content</legend>
            <div className="flex flex-wrap gap-1.5">
              {stage.types.map((t) => {
                const on = t.key === typeParts.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => !on && set("content_type", t.key)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs transition-colors",
                      on
                        ? "border-accent bg-accent text-accent-foreground"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
            {typeParts.key === OTHER_KEY && (
              <Input
                autoFocus
                aria-label={`What kind of ${stage.key} content`}
                placeholder="What kind is it? e.g. Q&A, Day in the life"
                maxLength={OTHER_MAX}
                value={typeParts.custom}
                onChange={(e) => set("content_type", otherContentType(e.target.value))}
              />
            )}
            <p className="min-h-[1.25rem] text-2xs text-muted-foreground">
              {chosenType ? chosenType.hint : "Pick the one that fits best."}
            </p>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Where it's posted</Label>
              <Select value={form.platform} onValueChange={(v) => set("platform", v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {IDEA_PLATFORMS.map((p) => (
                    <SelectItem key={p.key} value={p.key}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="idea-date">Post date (optional)</Label>
              <Input
                id="idea-date"
                type="date"
                value={form.scheduled_date}
                onChange={(e) => set("scheduled_date", e.target.value)}
              />
              <p className="text-2xs text-muted-foreground">
                Leave blank to keep it as an idea in Draft.
              </p>
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">How much to write</legend>
            <div className="inline-flex rounded-lg border border-border p-0.5">
              {SCRIPT_MODES.map((m) => {
                const on = m.key === form.script_mode;
                return (
                  <button
                    key={m.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set("script_mode", m.key as ScriptMode)}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-xs transition-colors",
                      on
                        ? "bg-secondary font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
            <p className="text-2xs text-muted-foreground">
              {SCRIPT_MODES.find((m) => m.key === form.script_mode)?.hint}
            </p>
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="idea-hook">Hook</Label>
            <Textarea
              id="idea-hook"
              rows={2}
              value={form.hook}
              onChange={(e) => set("hook", e.target.value)}
              placeholder="The first line, the thing that makes them stop scrolling."
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="idea-body">{scripted ? "Script" : "Notes (optional)"}</Label>
            <Textarea
              id="idea-body"
              rows={scripted ? 10 : 5}
              value={form.body}
              onChange={(e) => set("body", e.target.value)}
              placeholder={
                scripted
                  ? "Write it out line by line."
                  : "The main points, a story to tell, a stat to use, a reference video…"
              }
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="idea-cta">Call to action (optional)</Label>
            <Input
              id="idea-cta"
              value={form.cta}
              onChange={(e) => set("cta", e.target.value)}
              placeholder={'e.g. "Comment RESUME and I\'ll send it"'}
            />
          </div>

          {tried && problems.length > 0 && (
            <ul className="space-y-0.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : editingId ? "Save idea" : "Add idea"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
