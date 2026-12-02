/**
 * Rules for editing CRM pipelines and stages, kept pure so they're tested
 * directly. The writes live in crm-pipelines.server.ts.
 */

export type StageOutcome = "open" | "won" | "lost";
export type BoardSegment = "in_play" | "partial" | "closed_out";

export const OUTCOME_LABELS: Record<StageOutcome, string> = {
  open: "Open",
  won: "Won",
  lost: "Lost",
};

export const SEGMENT_LABELS: Record<BoardSegment, string> = {
  in_play: "In play",
  partial: "Partial",
  closed_out: "Closed out",
};

/** What each system stage is for, shown beside it in the editor. */
export const SYSTEM_STAGE_PURPOSE: Record<string, string> = {
  booked: "Calendly bookings land here",
  partial_submit: "Typeform partial applications land here",
};

export function outcomeOf(stage: {
  is_closed_won: boolean;
  is_closed_lost: boolean;
}): StageOutcome {
  return stage.is_closed_won ? "won" : stage.is_closed_lost ? "lost" : "open";
}

export function flagsFor(outcome: StageOutcome) {
  return { is_closed_won: outcome === "won", is_closed_lost: outcome === "lost" };
}

/** Where a new stage sits on the board by default: finished stages are
 *  "closed out", everything else "in play". */
export function defaultSegment(outcome: StageOutcome): BoardSegment {
  return outcome === "open" ? "in_play" : "closed_out";
}

export const MAX_NAME = 60;

/** Why `name` can't be used, or null. `taken` = the other active names. */
export function nameProblem(name: string, taken: readonly string[]): string | null {
  const n = name.trim();
  if (!n) return "Give it a name.";
  if (n.length > MAX_NAME) return `Keep it under ${MAX_NAME} characters.`;
  if (taken.some((t) => t.trim().toLowerCase() === n.toLowerCase()))
    return `There's already one called "${n}".`;
  return null;
}

/** A removed stage keeps its history but gives its name back, so a new
 *  stage can use it (names are unique per pipeline, removed ones included). */
export function removedName(name: string, now: Date, suffix = ""): string {
  const d = now.toISOString().slice(0, 10);
  return `${name} (removed ${d}${suffix})`.slice(0, 200);
}

/** Move one id up or down in an ordered list. */
export function moveInOrder(ids: readonly string[], id: string, dir: -1 | 1): string[] {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return [...ids];
  const out = [...ids];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
