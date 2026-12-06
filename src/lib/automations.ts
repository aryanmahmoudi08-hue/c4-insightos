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

export const RECIPES = [
  "call_reminders",
  "applied_not_booked",
  "payment_failed",
  "welcome",
  "no_show",
] as const;
export type Recipe = (typeof RECIPES)[number];

export type StepWhen =
  /** When the trigger happens (a call is booked, a payment fails...). */
  | { kind: "on_trigger" }
  /** This many minutes after the trigger. */
  | { kind: "after_trigger"; minutes: number }
  /** This many minutes before the call starts (call recipes only). */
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
  /** What "on_trigger" reads as in the editor: "When booked". */
  onTrigger: string;
  stops: string;
  /** Whether steps can be timed before a call. */
  hasCall: boolean;
  /** The {fields} its messages can use. */
  fields: readonly Field[];
  /** What turning it on starts, for the confirm prompt. */
  turnOn: string;
  defaultSteps: Step[];
};

const LEAD_FIELDS = ["first_name", "full_name", "business_name", "booking_link"] as const;
const CALL_FIELDS = [
  ...LEAD_FIELDS,
  "closer_name",
  "call_day",
  "call_time",
  "call_link",
] as const satisfies readonly Field[];
/** What Inbox templates can fill: the lead, the workspace and their next call. */
export const TEMPLATE_FIELDS: readonly Field[] = CALL_FIELDS;
const PAYMENT_FIELDS = [...LEAD_FIELDS, "amount", "offer_name"] as const satisfies readonly Field[];
const NO_SHOW_FIELDS = [...LEAD_FIELDS, "closer_name"] as const satisfies readonly Field[];

/** A no-show marked longer than this after the call gets no sequence: "we
 *  missed you" days later reads wrong. The form stores a bare call date as
 *  that day's midnight, so this leaves a full day for late logging. */
export const NO_SHOW_MAX_LOG_DELAY_MS = 2 * 24 * 3600_000;

export const RECIPE_INFO: Record<Recipe, RecipeInfo> = {
  call_reminders: {
    name: "Call reminders",
    trigger: "A call is booked",
    onTrigger: "When booked",
    stops: "Stops if the call is cancelled or no longer booked. Moved calls follow the new time.",
    hasCall: true,
    fields: CALL_FIELDS,
    turnOn:
      "Leads with booked calls start getting these texts and emails. Calls booked before now only get the reminders still ahead of them, never a late one.",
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
  applied_not_booked: {
    name: "Applied, not booked",
    trigger: "A full application comes in",
    onTrigger: "When they apply",
    stops:
      "Stops when they book a call or reply. Texts are skipped if someone on the team already reached out.",
    hasCall: false,
    fields: LEAD_FIELDS,
    turnOn:
      "People who apply from now on and don't book get these. Nobody who applied before now gets anything.",
    defaultSteps: [
      {
        id: "book_email",
        channel: "email",
        when: { kind: "after_trigger", minutes: 60 },
        subject: "Grab a time, {first_name}",
        body: "Hi {first_name},\n\nThanks for applying to {business_name}. The next step is a short call to see if it's a fit.\n\nPick a time here: {booking_link}\n\nIf none of the times work, reply to this email.\n\n{business_name}",
      },
      {
        id: "book_text",
        channel: "sms",
        when: { kind: "after_trigger", minutes: 120 },
        body: "Hi {first_name}, it's {business_name}. Saw your application come through. Want me to send you the link to book your call?",
      },
      {
        id: "next_day",
        channel: "email",
        when: { kind: "after_trigger", minutes: 24 * 60 },
        subject: "Still want to chat?",
        body: "Hi {first_name},\n\nMaking sure this didn't get buried. You can book your call here: {booking_link}\n\n{business_name}",
      },
    ],
  },
  payment_failed: {
    name: "Payment failed",
    trigger: "A payment fails",
    onTrigger: "When it fails",
    stops: "Stops when they pay. One at a time per person, however many retries fail.",
    hasCall: false,
    fields: PAYMENT_FIELDS,
    turnOn: "Payments that fail from now on get these. Earlier failures get nothing.",
    defaultSteps: [
      {
        id: "failed_email",
        channel: "email",
        when: { kind: "on_trigger" },
        subject: "Your payment didn't go through",
        body: "Hi {first_name},\n\nYour payment of {amount} didn't go through. Could you take a look at the card on file?\n\nReply to this email if you'd like a hand.\n\n{business_name}",
      },
      {
        id: "failed_text",
        channel: "sms",
        when: { kind: "after_trigger", minutes: 24 * 60 },
        body: "Hi {first_name}, it's {business_name}. Your payment of {amount} didn't go through. Can you take a look? Reply here if you need a hand.",
      },
    ],
  },
  welcome: {
    name: "Welcome",
    trigger: "A new client's first payment comes in",
    onTrigger: "When they pay",
    stops: "Once per client.",
    hasCall: false,
    fields: PAYMENT_FIELDS,
    turnOn:
      "New clients whose first payment comes in from now on get these. Existing clients get nothing.",
    defaultSteps: [
      {
        id: "welcome_email",
        channel: "email",
        when: { kind: "on_trigger" },
        subject: "Welcome to {business_name}",
        body: "Hi {first_name},\n\nWelcome to {business_name}. We're glad you're here.\n\nReply to this email any time you have a question. It comes straight to the team.\n\n{business_name}",
      },
      {
        id: "welcome_text",
        channel: "sms",
        when: { kind: "after_trigger", minutes: 10 },
        body: "Hi {first_name}, welcome to {business_name}! Save this number, it's the quickest way to reach us.",
      },
    ],
  },
  no_show: {
    name: "No-show",
    trigger: "A closer marks a call as a no-show",
    onTrigger: "When marked",
    stops:
      "Stops when they book again or reply. Texts are skipped if someone on the team already reached out. One at a time per person.",
    hasCall: false,
    fields: NO_SHOW_FIELDS,
    turnOn:
      "Calls marked as no-shows from now on get these. Earlier no-shows get nothing, and nor does one marked more than two days after the call.",
    defaultSteps: [
      {
        id: "rebook_text",
        channel: "sms",
        when: { kind: "after_trigger", minutes: 10 },
        body: "Hi {first_name}, it's {business_name}. Looks like we missed each other on the call. No worries! Want me to send you a link to grab a new time?",
      },
      {
        id: "rebook_email",
        channel: "email",
        when: { kind: "after_trigger", minutes: 24 * 60 },
        subject: "Want to find a new time?",
        body: "Hi {first_name},\n\nWe missed you on our call. Things come up, so no stress.\n\nIf you'd still like to chat, pick a new time here: {booking_link}\n\nOr reply to this email and we'll sort one out.\n\n{business_name}",
      },
      {
        id: "rebook_last",
        channel: "sms",
        when: { kind: "after_trigger", minutes: 3 * 24 * 60 },
        body: "Hi {first_name}, still keen to chat? Reply here and I'll send you a link to pick a new time.",
      },
    ],
  },
};

/* Message fields ------------------------------------------------------ */

export const FIELDS = {
  first_name: "Their first name",
  full_name: "Their full name",
  business_name: "Your workspace's name",
  booking_link: "Your booking link (Settings, Scheduling)",
  closer_name: "Who they're meeting",
  call_day: "The call's day, e.g. Thursday, Dec 10",
  call_time: "The call's time with time zone, e.g. 2:00 PM EST",
  call_link: "The meeting link",
  amount: "The payment's amount, e.g. $1,250",
  offer_name: "What they bought",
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

/** "$1,250", or "$99.50" when there are cents. */
export function formatAmount(
  cents: number | null | undefined,
  currency: string | null | undefined,
) {
  if (cents == null || !Number.isFinite(cents)) return null;
  const whole = cents % 100 === 0;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: (currency || "USD").toUpperCase(),
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: whole ? 0 : 2,
    }).format(cents / 100);
  } catch {
    return null; // an unknown currency code: leave the field empty rather than guess
  }
}

/* Timing --------------------------------------------------------------- */

/** How late an on-trigger step may still go out. */
export const ON_TRIGGER_GRACE_MS = 2 * 3600_000;

/** How late a timed step may still go out: a quarter of its delay, between
 *  5 and 60 minutes. A day-before text an hour late is fine; an hour-before
 *  text 40 minutes late is not. */
export function beforeCallGraceMs(minutes: number): number {
  return Math.min(60, Math.max(5, Math.round(minutes / 4))) * 60_000;
}

export function stepDueAt(when: StepWhen, triggerAt: string, callAt: string | null): Date {
  if (when.kind === "on_trigger") return new Date(triggerAt);
  if (when.kind === "after_trigger")
    return new Date(new Date(triggerAt).getTime() + when.minutes * 60_000);
  return new Date(new Date(callAt ?? NaN).getTime() - when.minutes * 60_000);
}

export type Decision = { do: "wait" } | { do: "send" } | { do: "skip"; reason: string };

export function stepDecision(
  step: Pick<Step, "when">,
  ctx: {
    now: Date;
    triggerAt: string;
    callAt?: string | null;
    enabledAt: string;
    /** Why a step whose trigger came before turn-on is skipped. */
    beforeOnReason?: string;
  },
): Decision {
  const now = ctx.now.getTime();
  const trigger = new Date(ctx.triggerAt).getTime();
  const callAt = ctx.callAt ? new Date(ctx.callAt).getTime() : null;
  if (callAt != null && now >= callAt)
    return { do: "skip", reason: "The call had already started." };
  if (step.when.kind === "before_call" && callAt == null)
    return { do: "skip", reason: "There's no call to time it by." };
  if (trigger < new Date(ctx.enabledAt).getTime() && step.when.kind !== "before_call")
    return {
      do: "skip",
      reason: ctx.beforeOnReason ?? "Happened before this automation was turned on.",
    };
  const due = stepDueAt(step.when, ctx.triggerAt, ctx.callAt ?? null).getTime();
  if (step.when.kind === "on_trigger")
    return now - due > ON_TRIGGER_GRACE_MS
      ? { do: "skip", reason: "Too late to send." }
      : { do: "send" };
  if (now < due) return { do: "wait" };
  if (now - due > beforeCallGraceMs(step.when.minutes))
    return {
      do: "skip",
      reason:
        step.when.kind === "before_call" && trigger > due
          ? "Booked after this reminder's time."
          : "Too late to send.",
    };
  return { do: "send" };
}

/* Editing --------------------------------------------------------------- */

export const MIN_DELAY_MINUTES = 5;
export const MAX_DELAY_MINUTES = 7 * 24 * 60;
export const MAX_STEPS = 6;

/** What's wrong with a recipe's steps, in words for the editor. Empty = fine. */
export function stepProblems(steps: Step[], recipe: Recipe = "call_reminders"): string[] {
  const info = RECIPE_INFO[recipe];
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
    if (s.when.kind === "before_call" && !info.hasCall)
      problems.push(`${n}: there's no call to time it by.`);
    if (s.when.kind !== "on_trigger") {
      const m = s.when.minutes;
      if (!Number.isInteger(m) || m < MIN_DELAY_MINUTES || m > MAX_DELAY_MINUTES)
        problems.push(
          `${n}: between ${MIN_DELAY_MINUTES} minutes and 7 days ${s.when.kind === "before_call" ? "before the call" : "after"}.`,
        );
    }
    const allowed = new Set<string>(info.fields);
    const bad = fieldsIn(`${s.subject ?? ""} ${s.body}`).filter((f) => !allowed.has(f));
    if (bad.length)
      problems.push(
        bad[0] in FIELDS
          ? `${n}: {${bad[0]}} isn't available in ${info.name}.`
          : `${n}: there's no {${bad[0]}} field.`,
      );
  });
  return problems;
}

/** "1 day before", "2 hours after", "30 minutes before", "When booked". */
export function whenLabel(when: StepWhen, onTrigger = "When booked"): string {
  if (when.kind === "on_trigger") return onTrigger;
  const m = when.minutes;
  const dir = when.kind === "before_call" ? "before" : "after";
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  if (m % 1440 === 0) return `${unit(m / 1440, "day")} ${dir}`;
  if (m % 60 === 0) return `${unit(m / 60, "hour")} ${dir}`;
  return `${unit(m, "minute")} ${dir}`;
}

/** A reply that confirms the call: "C", "confirm", "yes", "Confirmed!" */
export function isConfirmReply(body: string | null | undefined): boolean {
  return /^\s*(c|confirm|confirmed|yes|y|yep|yeah)\s*[.!]*\s*$/i.test(body ?? "");
}
