/**
 * Automation recipes, with no I/O: what each recipe does by default, the
 * message fields, and when a step is due, waiting, or should be skipped.
 * The scheduler side (who to run for, sending, recording) is in
 * automations.server.ts.
 *
 * Rules every step follows:
 *  - A recipe is off until a manager turns it on.
 *  - Nothing is sent late. A step whose moment passed more than a little
 *    while ago is skipped with the reason, never fired as a stale burst (on
 *    turning a recipe on, a scheduler outage, a call booked at short notice).
 *  - Nothing is sent with a hole in it. A message that names a field the
 *    call doesn't have (no meeting link, say) is skipped, never sent blank.
 */

export const RECIPES = ["call_reminders"] as const;
export type Recipe = (typeof RECIPES)[number];

export type StepWhen =
  /** When the trigger happens (a call is booked). */
  | { kind: "on_trigger" }
  /** This many minutes before the call starts. */
  | { kind: "before_call"; minutes: number };

export type Step = {
  /** Stable, so editing the steps never re-sends one that went out. */
  id: string;
  channel: "sms" | "email";
  when: StepWhen;
  subject?: string;
  body: string;
};

export type RecipeInfo = {
  name: string;
  trigger: string;
  stops: string;
  defaultSteps: Step[];
};

export const RECIPE_INFO: Record<Recipe, RecipeInfo> = {
  call_reminders: {
    name: "Call reminders",
    trigger: "A call is booked",
    stops: "Stops if the call is cancelled or no longer booked. Moved calls follow the new time.",
    defaultSteps: [
      {
        id: "confirm",
        channel: "email",
        when: { kind: "on_trigger" },
        subject: "You're booked: {call_day} at {call_time}",
        body: "Hi {first_name},\n\nYou're booked with {closer_name} on {call_day} at {call_time}.\n\nJoin here: {call_link}\n\nIf something comes up, reply to this email and we'll find a new time.\n\n{business_name}",
      },
      {
        id: "day_before",
        channel: "sms",
        when: { kind: "before_call", minutes: 24 * 60 },
        body: "Hi {first_name}, it's {business_name}. You're on with {closer_name} tomorrow at {call_time}. Reply C to confirm.",
      },
      {
        id: "hour_before",
        channel: "sms",
        when: { kind: "before_call", minutes: 60 },
        body: "Hi {first_name}, see you in an hour with {closer_name}. The link is in your confirmation email.",
      },
    ],
  },
};

/* Message fields ------------------------------------------------------ */

export const FIELDS = {
  first_name: "Their first name",
  full_name: "Their full name",
  business_name: "Your workspace's name",
  closer_name: "Who they're meeting",
  call_day: "The call's day, e.g. Thursday, Dec 10",
  call_time: "The call's time with time zone, e.g. 2:00 PM EST",
  call_link: "The meeting link",
} as const;
export type Field = keyof typeof FIELDS;

const FIELD_RE = /\{\s*([a-z_]+)\s*\}/gi;

/** Every {field} a message uses. */
export function fieldsIn(text: string): string[] {
  return [...new Set([...text.matchAll(FIELD_RE)].map((m) => m[1].toLowerCase()))];
}

export type Vars = Partial<Record<Field, string | null>>;

/** The message with its fields filled, and which fields had nothing to fill. */
export function renderTemplate(text: string, vars: Vars): { text: string; missing: string[] } {
  const missing: string[] = [];
  const out = text.replace(FIELD_RE, (whole, name: string) => {
    const key = name.toLowerCase() as Field;
    const v = vars[key];
    if (v == null || !String(v).trim()) {
      if (!missing.includes(key)) missing.push(key);
      return whole;
    }
    return String(v).trim();
  });
  return { text: out, missing };
}

/** Message fields for a call, in the workspace's time zone. */
export function callVars(input: {
  leadName: string | null;
  businessName: string | null;
  closerName: string | null;
  meetingLink: string | null;
  scheduledFor: string | null;
  timeZone: string | null;
}): Vars {
  const name = (input.leadName ?? "").trim();
  const at = input.scheduledFor ? new Date(input.scheduledFor) : null;
  const tz = input.timeZone || undefined;
  const ok = at && !Number.isNaN(at.getTime());
  return {
    first_name: name.split(/\s+/)[0] || null,
    full_name: name || null,
    business_name: input.businessName?.trim() || null,
    closer_name: input.closerName?.trim() || null,
    call_link: input.meetingLink?.trim() || null,
    // Without the workspace's time zone, a time would be a guess: leave it missing.
    call_day:
      ok && tz
        ? at.toLocaleDateString("en-US", {
            timeZone: tz,
            weekday: "long",
            month: "short",
            day: "numeric",
          })
        : null,
    call_time:
      ok && tz
        ? at.toLocaleTimeString("en-US", {
            timeZone: tz,
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
          })
        : null,
  };
}

/* Timing --------------------------------------------------------------- */

/** How late an on-booking step may still go out. */
export const ON_TRIGGER_GRACE_MS = 2 * 3600_000;

/** How late a before-the-call step may still go out: a quarter of its lead
 *  time, between 5 and 60 minutes. A day-before text an hour late is fine;
 *  an hour-before text 40 minutes late is not. */
export function beforeCallGraceMs(minutes: number): number {
  return Math.min(60, Math.max(5, Math.round(minutes / 4))) * 60_000;
}

export function stepDueAt(when: StepWhen, triggerAt: string, callAt: string): Date {
  return when.kind === "on_trigger"
    ? new Date(triggerAt)
    : new Date(new Date(callAt).getTime() - when.minutes * 60_000);
}

export type Decision = { do: "wait" } | { do: "send" } | { do: "skip"; reason: string };

export function stepDecision(
  step: Pick<Step, "when">,
  ctx: { now: Date; triggerAt: string; callAt: string; enabledAt: string },
): Decision {
  const now = ctx.now.getTime();
  const callAt = new Date(ctx.callAt).getTime();
  const due = stepDueAt(step.when, ctx.triggerAt, ctx.callAt).getTime();
  if (now >= callAt) return { do: "skip", reason: "The call had already started." };
  if (step.when.kind === "on_trigger") {
    if (new Date(ctx.triggerAt).getTime() < new Date(ctx.enabledAt).getTime())
      return { do: "skip", reason: "Booked before this automation was turned on." };
    if (now - due > ON_TRIGGER_GRACE_MS) return { do: "skip", reason: "Too late to send." };
    return { do: "send" };
  }
  if (now < due) return { do: "wait" };
  if (now - due > beforeCallGraceMs(step.when.minutes))
    return {
      do: "skip",
      reason:
        new Date(ctx.triggerAt).getTime() > due
          ? "Booked after this reminder's time."
          : "Too late to send.",
    };
  return { do: "send" };
}

/* Editing --------------------------------------------------------------- */

export const MIN_BEFORE_MINUTES = 5;
export const MAX_BEFORE_MINUTES = 7 * 24 * 60;
export const MAX_STEPS = 6;

/** What's wrong with a recipe's steps, in words for the editor. Empty = fine. */
export function stepProblems(steps: Step[]): string[] {
  const problems: string[] = [];
  if (steps.length > MAX_STEPS) problems.push(`Up to ${MAX_STEPS} steps.`);
  const ids = new Set<string>();
  steps.forEach((s, i) => {
    const n = `Step ${i + 1}`;
    if (!s.id || ids.has(s.id)) problems.push(`${n}: duplicate id.`);
    ids.add(s.id);
    if (!s.body.trim()) problems.push(`${n}: write the message.`);
    if (s.channel === "email" && !s.subject?.trim()) problems.push(`${n}: add a subject.`);
    if (s.channel === "sms" && s.body.length > 1000)
      problems.push(`${n}: texts up to 1000 characters.`);
    if (s.when.kind === "before_call") {
      const m = s.when.minutes;
      if (!Number.isInteger(m) || m < MIN_BEFORE_MINUTES || m > MAX_BEFORE_MINUTES)
        problems.push(`${n}: between ${MIN_BEFORE_MINUTES} minutes and 7 days before the call.`);
    }
    const unknown = fieldsIn(`${s.subject ?? ""} ${s.body}`).filter((f) => !(f in FIELDS));
    if (unknown.length) problems.push(`${n}: there's no {${unknown[0]}} field.`);
  });
  return problems;
}

/** "1 day before", "2 hours before", "30 minutes before", "When booked". */
export function whenLabel(when: StepWhen): string {
  if (when.kind === "on_trigger") return "When booked";
  const m = when.minutes;
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (m % 1440 === 0) return `${unit(m / 1440, "day")} before`;
  if (m % 60 === 0) return `${unit(m / 60, "hour")} before`;
  return `${unit(m, "minute")} before`;
}

/** A reply that confirms the call: "C", "confirm", "yes", "Confirmed!" */
export function isConfirmReply(body: string | null | undefined): boolean {
  return /^\s*(c|confirm|confirmed|yes|y|yep|yeah)\s*[.!]*\s*$/i.test(body ?? "");
}
