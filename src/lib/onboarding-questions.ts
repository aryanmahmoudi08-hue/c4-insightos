/**
 * The questions a workspace's mentee onboarding intake asks, and how each one
 * is read: red (a bottleneck that nearly stopped the sale), green (something
 * that worked, to double down on), or untagged.
 *
 * A workspace that has never connected a form or changed anything uses the
 * built-in list below — the intake Ascend's own offers already run. Once a
 * Typeform or Google Form is connected, its questions are pulled in as they
 * arrive and the workspace's own list (table `onboarding_form`) takes over.
 *
 * Answers are stored under a question's `key`. A built-in question keeps its
 * short key ("first_touchpoint"); a question from a connected form is keyed
 * by its exact wording, unless that wording is one of the built-in questions,
 * in which case it takes the built-in key so its tag, themes and content
 * mechanism scoring carry straight over.
 */
import { z } from "zod";
import { indexTypeformAnswers } from "./typeform-answers";
import { addWeights, emptyWeights, scoreText, type MechanismWeights } from "./content-mechanisms";

export type QType = "short" | "long" | "choice";
export type Section = "sales" | "fulfillment" | "logistics";
export type Signal = "bottleneck" | "double_down" | null;

export const OnboardingQuestionSchema = z.object({
  key: z.string().trim().min(1).max(300),
  label: z.string().trim().min(1).max(300),
  signal: z.enum(["bottleneck", "double_down"]).nullable().default(null),
  section: z.enum(["sales", "fulfillment", "logistics"]).nullable().optional(),
  type: z.enum(["short", "long", "choice"]).optional(),
  options: z.array(z.string().max(200)).max(50).optional(),
  hidden: z.boolean().optional(),
  /** Came from a connected form (as opposed to built in or added by hand). */
  fromForm: z.boolean().optional(),
});
export type OnboardingQuestion = z.infer<typeof OnboardingQuestionSchema>;
export const OnboardingQuestionsSchema = z.array(OnboardingQuestionSchema).max(200);

export const SECTION_META: Record<Section, { label: string; hint: string }> = {
  sales: { label: "Sales psychology", hint: "Feeds the content + coaching engine" },
  fulfillment: {
    label: "Fulfillment intake",
    hint: "What your coach / CSM needs to deliver outcomes",
  },
  logistics: { label: "Logistics", hint: "How and when to reach the mentee" },
};

const BOTTLENECK_KEYS = new Set(["objections_before", "join_sooner", "fear"]);
const DOUBLE_DOWN_KEYS = new Set([
  "first_touchpoint",
  "pivotal_moment",
  "beliefs_shifted",
  "content_type_helped",
]);

type BuiltIn = { key: string; q: string; type: QType; options?: string[]; section: Section };

export const BUILT_IN_QUESTIONS: BuiltIn[] = [
  // --- Sales psychology (feeds content/coaching) ---
  { section: "sales", key: "name", q: "Name", type: "short" },
  {
    section: "sales",
    key: "first_touchpoint",
    q: "What was the first piece of content / touchpoint that made you discover us?",
    type: "short",
  },
  {
    section: "sales",
    key: "pivotal_moment",
    q: "What was the moment you decided 'I have to work with them'?",
    type: "short",
  },
  {
    section: "sales",
    key: "objections_before",
    q: "What hesitations or doubts almost stopped you from joining?",
    type: "short",
  },
  {
    section: "sales",
    key: "join_sooner",
    q: "What could we have done to make you join 30 days sooner?",
    type: "long",
  },
  { section: "sales", key: "why_us", q: "Why did you choose us over competitors?", type: "long" },
  {
    section: "sales",
    key: "current_pain",
    q: "What is the #1 problem/frustration you're hoping we solve?",
    type: "short",
  },
  {
    section: "sales",
    key: "desired_identity",
    q: "12 months from now, who do you want to have become?",
    type: "short",
  },
  {
    section: "sales",
    key: "tried_before",
    q: "What have you tried before that didn't work, and why?",
    type: "long",
  },
  {
    section: "sales",
    key: "fear",
    q: "What's your biggest fear about this not working?",
    type: "long",
  },
  {
    section: "sales",
    key: "beliefs_shifted",
    q: "What belief [income wise] shifted when you saw our content?",
    type: "long",
  },
  {
    section: "sales",
    key: "content_type_helped",
    q: "Which content type helped most?",
    type: "choice",
    options: ["Reels", "Stories", "YouTube", "DMs", "Ads"],
  },
  {
    section: "sales",
    key: "experience_level",
    q: "Experience level",
    type: "choice",
    options: ["Beginner", "Intermediate", "Advanced"],
  },

  // --- Fulfillment intake (what the coach/CSM needs day 1) ---
  {
    section: "fulfillment",
    key: "current_revenue",
    q: "Current monthly revenue (or close estimate)",
    type: "short",
  },
  {
    section: "fulfillment",
    key: "target_revenue_90d",
    q: "Target monthly revenue 90 days from now",
    type: "short",
  },
  {
    section: "fulfillment",
    key: "north_star_outcome",
    q: "If we accomplish ONE thing together, what is it?",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "success_metric",
    q: "How will you measure success at day 30 / 60 / 90?",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "current_offer",
    q: "What are you selling right now? (offer, price, delivery)",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "audience_size",
    q: "Audience size + main platform (IG followers / email list / etc.)",
    type: "short",
  },
  {
    section: "fulfillment",
    key: "current_funnel",
    q: "Walk us through your current funnel: traffic → lead → sale",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "biggest_bottleneck",
    q: "What is the single biggest bottleneck stopping growth right now?",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "team_setup",
    q: "Who is on your team today? (setter, closer, editor, VA, etc.)",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "tech_stack",
    q: "Tools you use (CRM, scheduling, email, payments, automation)",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "weekly_hours",
    q: "Hours per week you can commit to implementation",
    type: "choice",
    options: ["<5", "5-10", "10-20", "20-40", "40+"],
  },
  {
    section: "fulfillment",
    key: "learning_style",
    q: "Preferred learning style",
    type: "choice",
    options: ["Watch & model", "Live coaching", "1:1 feedback", "Async written", "Do-it-with-me"],
  },
  {
    section: "fulfillment",
    key: "accountability_pref",
    q: "How do you want to be held accountable?",
    type: "choice",
    options: [
      "Weekly check-in",
      "Daily Slack",
      "Public scoreboard",
      "Hard deadlines",
      "Light touch",
    ],
  },
  {
    section: "fulfillment",
    key: "blockers_personal",
    q: "Anything personal we should know that could affect pace? (health, family, travel, etc.)",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "wins_so_far",
    q: "What's working right now that we should NOT change?",
    type: "long",
  },
  {
    section: "fulfillment",
    key: "non_negotiables",
    q: "Non-negotiables — things you will NOT do (channels, tactics, hours)",
    type: "long",
  },

  // --- Logistics ---
  { section: "logistics", key: "timezone", q: "Time zone", type: "short" },
  { section: "logistics", key: "best_contact", q: "Best way + time to reach you", type: "short" },
  {
    section: "logistics",
    key: "kickoff_date",
    q: "Earliest date you can start implementing this week",
    type: "short",
  },
];

const builtInSignal = (key: string): Signal =>
  BOTTLENECK_KEYS.has(key) ? "bottleneck" : DOUBLE_DOWN_KEYS.has(key) ? "double_down" : null;

/** The built-in intake as an editable question list. */
export function defaultQuestions(): OnboardingQuestion[] {
  return BUILT_IN_QUESTIONS.map((b) => ({
    key: b.key,
    label: b.q,
    signal: builtInSignal(b.key),
    section: b.section,
    type: b.type,
    ...(b.options ? { options: [...b.options] } : {}),
  }));
}

/** The workspace's list, or the built-in one when it has none saved. */
export function activeQuestions(saved: unknown): OnboardingQuestion[] {
  const parsed = OnboardingQuestionsSchema.safeParse(saved);
  return parsed.success && parsed.data.length ? parsed.data : defaultQuestions();
}

/** Wording compared loosely: case, spacing and punctuation don't matter. */
const looseText = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

const BUILT_IN_BY_TEXT = new Map(BUILT_IN_QUESTIONS.map((b) => [looseText(b.q), b]));

/** The key a form question's answers are stored under. */
export function keyForTitle(title: string): string {
  const clean = title.trim().slice(0, 300);
  return BUILT_IN_BY_TEXT.get(looseText(clean))?.key ?? clean;
}

/** A question from a connected form, carrying over a built-in's settings
 *  when it asks the same thing. */
export function questionFromTitle(title: string): OnboardingQuestion {
  const clean = title.trim().slice(0, 300);
  const b = BUILT_IN_BY_TEXT.get(looseText(clean));
  if (b)
    return {
      key: b.key,
      label: b.q,
      signal: builtInSignal(b.key),
      section: b.section,
      type: b.type,
      ...(b.options ? { options: [...b.options] } : {}),
      fromForm: true,
    };
  return { key: clean, label: clean, signal: null, type: "long", fromForm: true };
}

/**
 * Adds a form's questions to the workspace's list.
 *
 * With nothing saved yet the list becomes the form's questions alone (the
 * form replaces the built-in intake). Otherwise only questions the list
 * doesn't have are appended; nothing is removed or re-tagged, so a question
 * dropped from the form keeps its old answers readable.
 */
export function mergeFormQuestions(
  saved: OnboardingQuestion[] | null,
  titles: string[],
): { questions: OnboardingQuestion[]; added: number } {
  const base = saved ? [...saved] : [];
  const have = new Set(base.map((q) => q.key));
  let added = 0;
  for (const t of titles) {
    if (!t.trim()) continue;
    const q = questionFromTitle(t);
    if (have.has(q.key)) continue;
    have.add(q.key);
    base.push(q);
    added++;
  }
  return { questions: base, added };
}

/** Keys an answer object carries that aren't answers (bookkeeping). */
export const isMetaKey = (k: string) => k.startsWith("_");

const BUILT_IN_LABEL = new Map(BUILT_IN_QUESTIONS.map((b) => [b.key, b.q]));

/** Answers on an intake that no question in the list covers — kept visible
 *  rather than silently hidden when a question is removed or a form changes. */
export function otherAnswers(
  answers: Record<string, string>,
  questions: OnboardingQuestion[],
): { key: string; label: string; value: string }[] {
  const covered = new Set(questions.filter((q) => !q.hidden).map((q) => q.key));
  return Object.entries(answers)
    .filter(([k, v]) => !isMetaKey(k) && !covered.has(k) && String(v ?? "").trim())
    .map(([k, v]) => ({ key: k, label: BUILT_IN_LABEL.get(k) ?? k, value: String(v) }));
}

/** How many questions an intake actually answered. */
export function answeredCount(answers: Record<string, unknown> | null | undefined): number {
  return Object.entries(answers ?? {}).filter(
    ([k, v]) => !isMetaKey(k) && String(v ?? "").trim().length > 0,
  ).length;
}

/**
 * The three sales-psychology answers (first touchpoint, decision to join,
 * join-sooner) scored against the four content mechanisms with the same
 * keyword scorer Content Signals uses. A form that doesn't ask them scores
 * nothing — the intake shows as untagged rather than guessed at.
 */
export function mechanismSignalsFor(answers: Record<string, string>): MechanismWeights {
  let w = emptyWeights();
  w = addWeights(w, scoreText(answers.first_touchpoint, 1));
  w = addWeights(w, scoreText(answers.pivotal_moment, 1));
  w = addWeights(w, scoreText(answers.join_sooner, 1));
  return w;
}

/* ------------------------------------------------------------------ */
/* Submissions from a connected form                                   */
/* ------------------------------------------------------------------ */

export type OnboardingSubmission = {
  /** Answer by question key (see keyForTitle). */
  answers: Record<string, string>;
  /** Every question the form asks, in order, as worded. */
  questionTitles: string[];
  email: string | null;
  /** Stable id from the sender, to drop duplicate deliveries. */
  submissionId: string | null;
  source: "typeform" | "google_form";
  /** Typeform partial-submit delivery: questions are useful, answers are not final. */
  partial: boolean;
};

const str = (v: unknown): string =>
  Array.isArray(v)
    ? v.map(str).filter(Boolean).join(", ")
    : v == null
      ? ""
      : typeof v === "object"
        ? ""
        : String(v).trim();

/** Typeform field types that show text but ask nothing. */
const NOT_QUESTIONS = new Set(["statement", "group"]);

/**
 * Reads what a form posts to the onboarding endpoint:
 *   - Typeform's webhook: { event_type, form_response: {...} }
 *   - the Google Form Apps Script on the Onboarding page:
 *     { source: "google_form", questions: [...], responses: {...}, submission_id, email }
 *     (the script's `install` sends `questions` alone, so the list shows up
 *     before anyone submits).
 */
export function parseOnboardingSubmission(body: unknown): OnboardingSubmission | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;

  if (b.form_response && typeof b.form_response === "object") {
    const fr = b.form_response as {
      token?: unknown;
      definition?: { fields?: unknown } | null;
    };
    const idx = indexTypeformAnswers(fr);
    const fields = Array.isArray(fr.definition?.fields) ? fr.definition.fields : [];
    const questionTitles = fields
      .filter((f) => !NOT_QUESTIONS.has(str((f as { type?: unknown })?.type)))
      .map((f) => str((f as { title?: unknown })?.title))
      .filter(Boolean);
    // Answered questions the definition somehow left out still count.
    for (const t of Object.keys(idx.answersByTitle))
      if (!questionTitles.includes(t)) questionTitles.push(t);
    const answers: Record<string, string> = {};
    for (const [title, value] of Object.entries(idx.answersByTitle))
      if (value) answers[keyForTitle(title)] = value.slice(0, 4000);
    return {
      answers,
      questionTitles,
      email: idx.typedEmail || null,
      submissionId: typeof fr.token === "string" ? `typeform:${fr.token}` : null,
      source: "typeform",
      partial: b.event_type === "form_response_partial",
    };
  }

  const titles = Array.isArray(b.questions) ? b.questions.map(str).filter(Boolean) : [];
  const raw = b.responses && typeof b.responses === "object" ? b.responses : null;
  if (!raw && !titles.length) return null;
  const answers: Record<string, string> = {};
  for (const [q, v] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
    const title = q.trim();
    const value = str(v).slice(0, 4000);
    if (!title || !value) continue;
    answers[keyForTitle(title)] = value;
    if (!titles.includes(title)) titles.push(title);
  }
  const sid = str(b.submission_id);
  const email = str(b.email);
  return {
    answers,
    questionTitles: titles.map((t) => t.slice(0, 300)),
    email: /\S+@\S+\.\S+/.test(email) ? email : null,
    submissionId: sid ? `google_form:${sid}` : null,
    source: "google_form",
    partial: false,
  };
}

/** The tagged questions, for the AI prompts. */
export function taggedQuestions(questions: OnboardingQuestion[]) {
  const visible = questions.filter((q) => !q.hidden);
  return {
    bottleneck: visible.filter((q) => q.signal === "bottleneck"),
    doubleDown: visible.filter((q) => q.signal === "double_down"),
  };
}
