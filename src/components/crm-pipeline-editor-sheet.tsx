import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  createPipelineFn,
  createStageFn,
  removePipelineFn,
  removeStageFn,
  renamePipelineFn,
  reorderStagesFn,
  updateStageFn,
} from "@/lib/crm-pipelines.functions";
import {
  moveInOrder,
  nameProblem,
  OUTCOME_LABELS,
  outcomeOf,
  SEGMENT_LABELS,
  SYSTEM_STAGE_PURPOSE,
  type BoardSegment,
  type StageOutcome,
} from "@/lib/crm-pipeline-editor";
import type { BoardStage } from "@/lib/crm-board";

export type EditorPipeline = {
  id: string;
  name: string;
  is_default: boolean;
  system_key?: string | null;
};

const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/**
 * Rename, add, reorder and remove the stages of one pipeline, and add or
 * rename pipelines. Every change saves on its own (no "Save" step), then the
 * board refetches, so what's on the board is always what's stored.
 */
export function CrmPipelineEditorSheet({
  open,
  onOpenChange,
  orgId,
  devBypass,
  pipeline,
  pipelines,
  stages,
  leadCounts,
  onChanged,
  onSelectPipeline,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  orgId: string | undefined;
  devBypass: boolean;
  pipeline: EditorPipeline | null;
  pipelines: EditorPipeline[];
  stages: BoardStage[];
  leadCounts: Map<string, number>;
  onChanged: () => void;
  onSelectPipeline: (id: string) => void;
}) {
  const createPipeline = useServerFn(createPipelineFn);
  const renamePipeline = useServerFn(renamePipelineFn);
  const removePipeline = useServerFn(removePipelineFn);
  const createStage = useServerFn(createStageFn);
  const updateStage = useServerFn(updateStageFn);
  const reorderStages = useServerFn(reorderStagesFn);
  const removeStage = useServerFn(removeStageFn);

  const [pipelineName, setPipelineName] = useState(pipeline?.name ?? "");
  const [newStage, setNewStage] = useState("");
  const [newOutcome, setNewOutcome] = useState<StageOutcome>("open");
  const [newPipeline, setNewPipeline] = useState("");
  const [removing, setRemoving] = useState<BoardStage | null>(null);

  useEffect(() => setPipelineName(pipeline?.name ?? ""), [pipeline?.id, pipeline?.name]);

  // One mutation wrapper: every edit needs the same guard, toast and refetch.
  const run = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => {
      if (devBypass) throw new Error("Sign in to edit pipelines — dev preview is read-only.");
      if (!orgId) throw new Error("No workspace.");
      return fn();
    },
    onSuccess: () => onChanged(),
    onError: (e) => toast.error(errText(e)),
  });
  const busy = run.isPending;

  if (!pipeline) return null;
  const otherPipelineNames = pipelines.filter((p) => p.id !== pipeline.id).map((p) => p.name);
  const pipelineNameProblem =
    pipelineName.trim() === pipeline.name ? null : nameProblem(pipelineName, otherPipelineNames);

  const saveStageName = (stage: BoardStage, name: string) => {
    if (name.trim() === stage.name) return;
    const problem = nameProblem(
      name,
      stages.filter((s) => s.id !== stage.id).map((s) => s.name),
    );
    if (problem) return toast.error(problem);
    run.mutate(() =>
      updateStage({ data: { orgId: orgId!, stageId: stage.id, name: name.trim() } }),
    );
  };

  const move = (id: string, dir: -1 | 1) => {
    const ids = moveInOrder(
      stages.map((s) => s.id),
      id,
      dir,
    );
    run.mutate(() =>
      reorderStages({ data: { orgId: orgId!, pipelineId: pipeline.id, stageIds: ids } }),
    );
  };

  const addStage = () => {
    const problem = nameProblem(
      newStage,
      stages.map((s) => s.name),
    );
    if (problem) return toast.error(problem);
    run.mutate(
      () =>
        createStage({
          data: {
            orgId: orgId!,
            pipelineId: pipeline.id,
            name: newStage.trim(),
            outcome: newOutcome,
          },
        }),
      { onSuccess: () => setNewStage("") },
    );
  };

  const addPipeline = () => {
    const problem = nameProblem(
      newPipeline,
      pipelines.map((p) => p.name),
    );
    if (problem) return toast.error(problem);
    run.mutate(() => createPipeline({ data: { orgId: orgId!, name: newPipeline.trim() } }), {
      onSuccess: (res) => {
        setNewPipeline("");
        const id = (res as { pipelineId?: string } | undefined)?.pipelineId;
        if (id) onSelectPipeline(id);
        toast.success("Pipeline added");
      },
    });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Edit pipeline</SheetTitle>
          <SheetDescription>
            Changes save as you make them and apply to everyone on the team.
          </SheetDescription>
        </SheetHeader>

        <div className="mt-6 space-y-8">
          <section className="space-y-2">
            <label className="text-sm font-medium" htmlFor="pipeline-name">
              Pipeline name
            </label>
            <div className="flex gap-2">
              <Input
                id="pipeline-name"
                value={pipelineName}
                maxLength={60}
                onChange={(e) => setPipelineName(e.target.value)}
              />
              <Button
                variant="outline"
                disabled={busy || pipelineName.trim() === pipeline.name || !!pipelineNameProblem}
                onClick={() =>
                  run.mutate(
                    () =>
                      renamePipeline({
                        data: { orgId: orgId!, pipelineId: pipeline.id, name: pipelineName.trim() },
                      }),
                    { onSuccess: () => toast.success("Pipeline renamed") },
                  )
                }
              >
                Rename
              </Button>
            </div>
            {pipelineNameProblem && (
              <p className="text-xs text-destructive">{pipelineNameProblem}</p>
            )}
          </section>

          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-medium">Stages</h3>
              <p className="text-xs text-muted-foreground">
                In board order. <span className="font-medium text-foreground">Outcome</span> decides
                whether a lead here counts as won or lost;{" "}
                <span className="font-medium text-foreground">Section</span> is which board tab the
                column sits under.
              </p>
            </div>
            <ol className="divide-y divide-border rounded-lg border border-border">
              {stages.map((s, i) => (
                <StageRow
                  key={s.id}
                  stage={s}
                  leads={leadCounts.get(s.id) ?? 0}
                  first={i === 0}
                  last={i === stages.length - 1}
                  busy={busy}
                  onRename={(name) => saveStageName(s, name)}
                  onOutcome={(outcome) =>
                    run.mutate(() =>
                      updateStage({ data: { orgId: orgId!, stageId: s.id, outcome } }),
                    )
                  }
                  onSegment={(segment) =>
                    run.mutate(() =>
                      updateStage({ data: { orgId: orgId!, stageId: s.id, segment } }),
                    )
                  }
                  onMove={(dir) => move(s.id, dir)}
                  onRemove={() => setRemoving(s)}
                  canRemove={stages.length > 1}
                />
              ))}
            </ol>

            <div className="flex flex-wrap gap-2">
              <Input
                value={newStage}
                maxLength={60}
                placeholder="New stage name"
                className="min-w-0 flex-1"
                onChange={(e) => setNewStage(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addStage()}
              />
              <Select value={newOutcome} onValueChange={(v) => setNewOutcome(v as StageOutcome)}>
                <SelectTrigger className="w-[100px]" aria-label="Outcome for the new stage">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(OUTCOME_LABELS) as StageOutcome[]).map((o) => (
                    <SelectItem key={o} value={o}>
                      {OUTCOME_LABELS[o]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button onClick={addStage} disabled={busy || !newStage.trim()}>
                <Plus className="h-4 w-4" />
                <span className="ml-1">Add stage</span>
              </Button>
            </div>
          </section>

          <section className="space-y-2 border-t border-border pt-6">
            <h3 className="text-sm font-medium">Add a pipeline</h3>
            <p className="text-xs text-muted-foreground">
              For a separate process — renewals, partnerships. It starts with one stage.
            </p>
            <div className="flex gap-2">
              <Input
                value={newPipeline}
                maxLength={60}
                placeholder="Pipeline name"
                onChange={(e) => setNewPipeline(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addPipeline()}
              />
              <Button
                variant="outline"
                onClick={addPipeline}
                disabled={busy || !newPipeline.trim()}
              >
                Add
              </Button>
            </div>
            {!pipeline.system_key && !pipeline.is_default && (
              <Button
                variant="ghost"
                size="sm"
                className="px-0 text-destructive hover:bg-transparent hover:text-destructive"
                disabled={busy}
                onClick={() => {
                  if (!confirm(`Remove the "${pipeline.name}" pipeline?`)) return;
                  run.mutate(
                    () => removePipeline({ data: { orgId: orgId!, pipelineId: pipeline.id } }),
                    {
                      onSuccess: () => {
                        toast.success("Pipeline removed");
                        onOpenChange(false);
                        const fallback = pipelines.find((p) => p.is_default) ?? pipelines[0];
                        if (fallback) onSelectPipeline(fallback.id);
                      },
                    },
                  );
                }}
              >
                Remove this pipeline
              </Button>
            )}
          </section>
        </div>

        <RemoveStageDialog
          stage={removing}
          stages={stages}
          pipelines={pipelines}
          pipelineId={pipeline.id}
          leads={removing ? (leadCounts.get(removing.id) ?? 0) : 0}
          busy={busy}
          onCancel={() => setRemoving(null)}
          onConfirm={(moveTo) =>
            run.mutate(
              () => removeStage({ data: { orgId: orgId!, stageId: removing!.id, moveTo } }),
              {
                onSuccess: (res) => {
                  const moved = (res as { moved?: number } | undefined)?.moved ?? 0;
                  toast.success(
                    moved
                      ? `Stage removed — ${moved} lead${moved === 1 ? "" : "s"} moved`
                      : "Stage removed",
                  );
                  setRemoving(null);
                },
              },
            )
          }
        />
      </SheetContent>
    </Sheet>
  );
}

function StageRow({
  stage,
  leads,
  first,
  last,
  busy,
  canRemove,
  onRename,
  onOutcome,
  onSegment,
  onMove,
  onRemove,
}: {
  stage: BoardStage;
  leads: number;
  first: boolean;
  last: boolean;
  busy: boolean;
  canRemove: boolean;
  onRename: (name: string) => void;
  onOutcome: (o: StageOutcome) => void;
  onSegment: (s: BoardSegment) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(stage.name);
  useEffect(() => setName(stage.name), [stage.name]);
  const purpose = stage.system_key ? SYSTEM_STAGE_PURPOSE[stage.system_key] : null;

  return (
    <li className="space-y-2 px-3 py-3">
      <div className="flex items-center gap-1.5">
        <div className="flex flex-col">
          <button
            type="button"
            className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
            disabled={first || busy}
            onClick={() => onMove(-1)}
            aria-label={`Move ${stage.name} up`}
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
            disabled={last || busy}
            onClick={() => onMove(1)}
            aria-label={`Move ${stage.name} down`}
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
        </div>
        <Input
          value={name}
          maxLength={60}
          className="h-8 min-w-0 flex-1"
          aria-label="Stage name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => onRename(name)}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
          {leads} {leads === 1 ? "lead" : "leads"}
        </span>
        {purpose ? (
          <span
            className="p-1.5 text-muted-foreground"
            title="Used by an automation — can't be removed"
          >
            <Lock className="h-3.5 w-3.5" />
          </span>
        ) : (
          <button
            type="button"
            className="rounded p-1.5 text-muted-foreground hover:text-destructive disabled:opacity-30"
            disabled={busy || !canRemove}
            onClick={onRemove}
            aria-label={`Remove ${stage.name}`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-7">
        <Select value={outcomeOf(stage)} onValueChange={(v) => onOutcome(v as StageOutcome)}>
          <SelectTrigger className="h-7 w-[96px] text-xs" aria-label="Outcome">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(OUTCOME_LABELS) as StageOutcome[]).map((o) => (
              <SelectItem key={o} value={o}>
                {OUTCOME_LABELS[o]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={stage.board_segment ?? "in_play"}
          onValueChange={(v) => onSegment(v as BoardSegment)}
        >
          <SelectTrigger className="h-7 w-[116px] text-xs" aria-label="Board section">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(SEGMENT_LABELS) as BoardSegment[]).map((s) => (
              <SelectItem key={s} value={s}>
                {SEGMENT_LABELS[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {purpose && <span className="text-xs text-muted-foreground">{purpose}</span>}
      </div>
    </li>
  );
}

/** Removing a stage with leads in it asks where they go — a lead is never
 *  left without a stage by an edit. */
function RemoveStageDialog({
  stage,
  stages,
  pipelines,
  pipelineId,
  leads,
  busy,
  onCancel,
  onConfirm,
}: {
  stage: BoardStage | null;
  stages: BoardStage[];
  pipelines: EditorPipeline[];
  pipelineId: string;
  leads: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (moveTo: string | null) => void;
}) {
  const targets = stages.filter((s) => s.id !== stage?.id);
  const [moveTo, setMoveTo] = useState<string>("");
  useEffect(() => setMoveTo(targets[0]?.id ?? ""), [stage?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const box = useRef<HTMLDivElement>(null);
  // The confirm sits below the stage list; bring it into view when it opens.
  useEffect(() => {
    if (stage) box.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [stage]);
  if (!stage) return null;
  const here = pipelines.find((p) => p.id === pipelineId)?.name ?? "this pipeline";

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={`Remove ${stage.name}`}
      className="mt-6 space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-4"
    >
      <div className="text-sm font-medium">Remove “{stage.name}”?</div>
      <p className="text-xs text-muted-foreground">
        The stage leaves the board; its history stays in each lead’s activity.
        {leads > 0 &&
          ` Its ${leads} lead${leads === 1 ? "" : "s"} and any Closer lead status that pointed here move to:`}
      </p>
      <Select value={moveTo} onValueChange={setMoveTo}>
        <SelectTrigger className="h-8" aria-label="Move leads to">
          <SelectValue placeholder="Pick a stage" />
        </SelectTrigger>
        <SelectContent>
          {targets.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {here} → {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={busy || (leads > 0 && !moveTo)}
          onClick={() => onConfirm(moveTo || null)}
        >
          Remove stage
        </Button>
      </div>
    </div>
  );
}
