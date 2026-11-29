/**
 * The rules an SMS blast has to follow to actually get delivered, and to be
 * lawful. Pure, so each is tested directly.
 *
 *  - Opt-outs. A reply of STOP (or the other carrier keywords) means never
 *    text that number again until it replies START. Every send checks the
 *    workspace's opt-out list first.
 *  - Sendblue's "before the first reply" rules (docs.sendblue.com/limits):
 *    until a contact has replied, a message may not contain links, phone
 *    numbers, emails or media, and may be at most 300 characters. A blast
 *    mostly reaches people who have never replied, so the composer checks
 *    these up front rather than letting every message bounce.
 *  - Per-line pacing. Sendblue caps how many new contacts one line may text:
 *    15 an hour and 50 a day on its standard plan. A blast is a queue that
 *    drips out under those caps — configurable, because they depend on the
 *    plan Sendblue puts the account on.
 *  - Quiet hours. No marketing texts at night in the business's timezone.
 */
import { isValidTimeZone, localHourIn } from "../zoned-time";

const OPT_OUT_WORDS = new Set([
  "STOP",
  "STOPALL",
  "UNSUBSCRIBE",
  "CANCEL",
  "END",
  "QUIT",
  "OPTOUT",
  "OPT OUT",
  "REVOKE",
]);
const OPT_IN_WORDS = new Set(["START", "UNSTOP", "SUBSCRIBE"]);

const keyword = (body: string | null | undefined) =>
  (body ?? "")
    .trim()
    .toUpperCase()
    .replace(/[.!\s]+$/g, "")
    .replace(/\s+/g, " ");

/** The whole reply is an opt-out keyword ("stop", "STOP.", "Unsubscribe"). */
export function isOptOutReply(body: string | null | undefined): boolean {
  return OPT_OUT_WORDS.has(keyword(body));
}

export function isOptInReply(body: string | null | undefined): boolean {
  return OPT_IN_WORDS.has(keyword(body));
}

export const OPT_OUT_FOOTER = "Reply STOP to opt out";

/** First-name merge field: {first_name} → "Ada", or "there" when unknown. */
export function renderSmsBody(
  template: string,
  lead: { full_name?: string | null },
  footer: boolean,
): string {
  const first = (lead.full_name ?? "").trim().split(/\s+/)[0] || "there";
  const body = template.replace(/\{\s*first_name\s*\}/gi, first).trim();
  return footer ? `${body}\n\n${OPT_OUT_FOOTER}` : body;
}

export const PRE_REPLY_MAX_CHARS = 300;

export type ContentIssue = { code: string; message: string };

/**
 * Why Sendblue would decline this as a first message to someone who has
 * never replied. Measured on the longest a rendered message can be (the
 * merge field filled with a long first name), footer included.
 */
export function preReplyIssues(template: string, footer: boolean): ContentIssue[] {
  const longest = renderSmsBody(template, { full_name: "Maximiliano" }, footer);
  const issues: ContentIssue[] = [];
  if (!template.trim()) issues.push({ code: "empty", message: "The message is empty." });
  if (longest.length > PRE_REPLY_MAX_CHARS)
    issues.push({
      code: "too_long",
      message: `Up to ${PRE_REPLY_MAX_CHARS} characters before someone has replied — this can reach ${longest.length}.`,
    });
  if (
    /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|co|io|net|org|app|ai|ly|me|link|page)\b/i.test(
      template,
    )
  )
    issues.push({
      code: "link",
      message: "No links until someone has replied. Ask them to reply first, then send the link.",
    });
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(template))
    issues.push({ code: "email", message: "No email addresses until someone has replied." });
  if (/(\+?\d[\d\s().-]{8,}\d)/.test(template))
    issues.push({ code: "phone", message: "No phone numbers until someone has replied." });
  return issues;
}

export type SmsPacing = {
  /** New contacts per line per rolling hour. Sendblue standard plan: 15. */
  perHour: number;
  /** New contacts per line per day. Sendblue standard plan: 50. */
  perDay: number;
  /** Local hour sending may start (inclusive). */
  quietEndHour: number;
  /** Local hour sending stops (exclusive). */
  quietStartHour: number;
};

/** Inside the allowed sending hours in the business timezone. No timezone
 *  set → closed, rather than guessing whose night it is. */
export function sendWindowOpen(timeZone: string | null | undefined, p: SmsPacing, now: Date) {
  if (!isValidTimeZone(timeZone)) return false;
  const h = localHourIn(timeZone, now);
  return h >= p.quietEndHour && h < p.quietStartHour;
}

/** How many more may go out right now under both caps. */
export function sendBudget(sentLastHour: number, sentLastDay: number, p: SmsPacing): number {
  return Math.max(0, Math.min(p.perHour - sentLastHour, p.perDay - sentLastDay));
}

/** Sendblue error keys that mean "this line is out of budget for now", not
 *  "this recipient failed": the recipient goes back in the queue. */
export const SENDBLUE_RETRY_LATER_KEYS = new Set([
  "LINE_HOURLY_LIMIT_REACHED",
  "LINE_DAILY_LIMIT_REACHED",
]);
