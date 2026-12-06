/**
 * One lead's conversation: every message (texts, emails, calls, team notes) and every step of their journey, in one thread ordered by time.
 * Pure, so the merging and folding are tested directly.
 *
 * Messages get bubbles. Journey steps (applied, booked, paid…) are quiet
 * lines between them. When more than FOLD_AFTER journey steps come in a row on
 * the same day with no message between them, they fold into one line the rep
 * can open, so the chat itself stays readable.
 */
import type { JourneyStep } from "./lead-journey";

export const FOLD_AFTER = 3;

export type ConvMessage =
  | {
      kind: "text";
      id: string;
      at: string;
      direction: "inbound" | "outbound";
      body: string | null;
      status: string;
      /** "iMessage" / "SMS" when the provider said which. */
      service: string | null;
      /** Who sent it from our side, when a person did. */
      author: string | null;
      /** Sent as part of a blast, with its name. */
      blast: string | null;
      /** Sent by an automation, with its name. */
      automation: string | null;
    }
  | {
      kind: "email";
      id: string;
      at: string;
      direction: "inbound" | "outbound";
      subject: string | null;
      /** A reply without the quoted email under it. */
      body: string | null;
      status: string;
      /** Why it failed or bounced, when it did. */
      error: string | null;
      author: string | null;
      /** Sent by an automation, with its name. */
      automation: string | null;
    }
  | {
      kind: "call";
      id: string;
      at: string;
      direction: "inbound" | "outbound";
      status: string;
      durationSeconds: number | null;
      disposition: string | null;
      notes: string | null;
      author: string | null;
      recordingIds: string[];
    }
  | { kind: "note"; id: string; at: string; body: string; author: string | null };

export type ConvItem =
  | { type: "day"; key: string; day: string }
  | { type: "step"; key: string; step: JourneyStep }
  | { type: "fold"; key: string; steps: JourneyStep[] }
  | { type: "message"; key: string; message: ConvMessage };

/** Calendar day of an instant in a time zone, as YYYY-MM-DD. */
export function dayKey(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return parts; // en-CA formats as YYYY-MM-DD
}

export function buildConversation(
  steps: JourneyStep[],
  messages: ConvMessage[],
  opts: { timeZone?: string; show?: "all" | "messages" | "journey" } = {},
): ConvItem[] {
  const show = opts.show ?? "all";
  type Entry = { at: string; step?: JourneyStep; message?: ConvMessage; i: number };
  const entries: Entry[] = [
    ...(show === "messages" ? [] : steps.map((step, i) => ({ at: step.at, step, i }))),
    ...(show === "journey"
      ? []
      : messages.map((message, i) => ({ at: message.at, message, i: steps.length + i }))),
  ];
  // Oldest first; at the same instant a journey step comes before a message
  // (they applied, then the automation emailed them).
  entries.sort((a, b) => a.at.localeCompare(b.at) || a.i - b.i);

  const out: ConvItem[] = [];
  let lastDay = "";
  let run: JourneyStep[] = [];
  const flush = () => {
    if (!run.length) return;
    if (run.length > FOLD_AFTER) {
      out.push({ type: "fold", key: `f:${out.length}:${run[0].at}`, steps: run });
    } else {
      for (const s of run) out.push({ type: "step", key: `s:${out.length}:${s.at}`, step: s });
    }
    run = [];
  };

  for (const e of entries) {
    const day = dayKey(e.at, opts.timeZone);
    if (day !== lastDay) {
      flush();
      out.push({ type: "day", key: `d:${day}`, day });
      lastDay = day;
    }
    if (e.step) {
      run.push(e.step);
    } else if (e.message) {
      flush();
      out.push({ type: "message", key: `m:${e.message.kind}:${e.message.id}`, message: e.message });
    }
  }
  flush();
  return out;
}

/** Whether the lead has ever texted back (Sendblue's first-message rules stop applying). */
export function hasReplied(messages: ConvMessage[]): boolean {
  return messages.some((m) => m.kind === "text" && m.direction === "inbound");
}
