/**
 * Content ideas: the funnel framework and the rules for saving one.
 *
 * Every idea sits at one funnel stage and has one content type from that
 * stage. The types are Ascend's own TOF/MOF/BOF definitions (2026-12-11),
 * plus one per stage the team found missing (marked below).
 */

export type FunnelStage = "TOF" | "MOF" | "BOF";

export type ContentType = { key: string; label: string; hint: string };

/**
 * "Other", in every stage, for an idea none of the types fit. The person can
 * say what kind it is; that's stored as `other:<what they wrote>` in
 * content_type (text, max 60), so no migration or new column.
 */
export const OTHER_KEY = "other";
const OTHER_TYPE: ContentType = {
  key: OTHER_KEY,
  label: "Other",
  hint: "None of these fit. Say what kind it is, if you like.",
};
export const OTHER_MAX = 50;

/** Split a content_type into its key and, for Other, what the person wrote. */
export function parseContentType(type: string | null | undefined): {
  key: string;
  custom: string;
} {
  if (!type) return { key: "", custom: "" };
  if (type === OTHER_KEY || type.startsWith(`${OTHER_KEY}:`))
    return { key: OTHER_KEY, custom: type.slice(OTHER_KEY.length + 1) };
  return { key: type, custom: "" };
}

/** content_type for Other with an optional description. */
export function otherContentType(custom: string): string {
  // Not trimmed here, so a space can be typed; ideaRow tidies it on save.
  const c = custom.replace(/^\s+/, "").slice(0, OTHER_MAX);
  return c ? `${OTHER_KEY}:${c}` : OTHER_KEY;
}

export const FUNNEL_STAGES: {
  key: FunnelStage;
  label: string;
  job: string;
  types: ContentType[];
}[] = [
  {
    key: "TOF",
    label: "Top of funnel",
    job: "Reach new people and make them stop scrolling.",
    types: [
      { key: "aspirational", label: "Aspirational", hint: "The life or result they want." },
      { key: "controversial", label: "Controversial", hint: "A take people argue with." },
      { key: "relatable", label: "Relatable", hint: '"That\'s literally me."' },
      { key: "authentic", label: "Authentic", hint: "Real, unpolished, personal." },
      {
        key: "thought_provoking",
        label: "Thought-provoking",
        hint: "Makes them rethink something.",
      },
      // Added: reach content whose job is just to be watched to the end.
      { key: "entertaining", label: "Entertaining", hint: "Fun first — trends, skits, stories." },
      OTHER_TYPE,
    ],
  },
  {
    key: "MOF",
    label: "Middle of funnel",
    job: "Turn viewers into followers who trust you.",
    types: [
      { key: "educational", label: "Educational", hint: "Teach one useful thing." },
      { key: "authoritative", label: "Authoritative", hint: "Show you know this space cold." },
      { key: "insightful", label: "Insightful", hint: "A point of view they haven't heard." },
      { key: "credible", label: "Credible", hint: "Why you're worth listening to." },
      {
        key: "solution_oriented",
        label: "Solution-oriented",
        hint: "Their problem, and the way out.",
      },
      // Added: process and day-to-day, which builds trust without teaching.
      {
        key: "behind_the_scenes",
        label: "Behind the scenes",
        hint: "How you and your clients work.",
      },
      OTHER_TYPE,
    ],
  },
  {
    key: "BOF",
    label: "Bottom of funnel",
    job: "Get the people who already trust you to buy.",
    types: [
      { key: "credibility", label: "Credibility", hint: "Straight credentials and track record." },
      { key: "proof", label: "Proof-driven", hint: "Client results, testimonials, case studies." },
      {
        key: "objection_handling",
        label: "Objection pre-handling",
        hint: "FAQ videos — answer the doubt before the call.",
      },
      { key: "action", label: "Action-oriented", hint: "A clear reason to apply or book now." },
      // Added: buyers comparing you with doing it alone or another offer.
      { key: "comparison", label: "Comparison", hint: "You vs. DIY or the alternatives." },
      OTHER_TYPE,
    ],
  },
];

export const SCRIPT_MODES = [
  {
    key: "hook_notes",
    label: "Hook + notes",
    hint: "The hook and the main points. Riff the rest.",
  },
  { key: "full_script", label: "Full script", hint: "Every line written out." },
] as const;
export type ScriptMode = (typeof SCRIPT_MODES)[number]["key"];

/** `content_pieces.platform` values an idea can be made for. */
export const IDEA_PLATFORMS = [
  { key: "reel", label: "Instagram Reel" },
  { key: "tiktok", label: "TikTok" },
  { key: "youtube_short", label: "YouTube Short" },
  { key: "youtube", label: "YouTube video" },
  { key: "carousel", label: "Carousel" },
  { key: "story_sequence", label: "Story sequence" },
  { key: "post", label: "Post (LinkedIn, X, …)" },
  { key: "email", label: "Email" },
  { key: "ad_creative", label: "Ad creative" },
  { key: "vsl", label: "VSL" },
  { key: "other", label: "Other" },
] as const;
export type IdeaPlatform = (typeof IDEA_PLATFORMS)[number]["key"];

export type ContentIdeaInput = {
  title: string;
  funnel_stage: FunnelStage;
  content_type: string;
  platform: string;
  script_mode: ScriptMode;
  hook: string;
  body: string;
  cta: string;
  scheduled_date: string;
};

export function contentTypeLabel(
  stage: string | null | undefined,
  type: string | null | undefined,
): string | null {
  if (!type) return null;
  const parsed = parseContentType(type);
  if (parsed.key === OTHER_KEY) return parsed.custom.trim() || OTHER_TYPE.label;
  const s = FUNNEL_STAGES.find((f) => f.key === stage);
  return (
    s?.types.find((t) => t.key === type)?.label ??
    FUNNEL_STAGES.flatMap((f) => f.types).find((t) => t.key === type)?.label ??
    null
  );
}

/** What's missing or wrong, as a person would say it. Empty = ready to save. */
export function ideaProblems(input: ContentIdeaInput): string[] {
  const problems: string[] = [];
  if (!input.title.trim()) problems.push("Give the idea a title.");
  const stage = FUNNEL_STAGES.find((s) => s.key === input.funnel_stage);
  if (!stage) problems.push("Pick top, middle or bottom of funnel.");
  else if (!stage.types.some((t) => t.key === parseContentType(input.content_type).key))
    problems.push(`Pick what kind of ${stage.key} content it is.`);
  if (!IDEA_PLATFORMS.some((p) => p.key === input.platform))
    problems.push("Pick where it's posted.");
  if (!input.hook.trim()) problems.push("Write the hook.");
  if (input.script_mode === "full_script" && !input.body.trim())
    problems.push("Write the script, or switch to Hook + notes.");
  if (input.scheduled_date && !/^\d{4}-\d{2}-\d{2}$/.test(input.scheduled_date))
    problems.push("The date isn't a real date.");
  return problems;
}

/** The `content_pieces` columns an idea writes. Blank optional text is null. */
export function ideaRow(input: ContentIdeaInput) {
  const opt = (v: string) => (v.trim() ? v.trim() : null);
  return {
    title: input.title.trim(),
    funnel_stage: input.funnel_stage,
    content_type: tidyContentType(input.content_type),
    platform: input.platform,
    script_mode: input.script_mode,
    hook: input.hook.trim(),
    body: opt(input.body),
    cta: opt(input.cta),
    scheduled_date: input.scheduled_date || null,
  };
}

function tidyContentType(type: string): string {
  const p = parseContentType(type);
  return p.key === OTHER_KEY ? otherContentType(p.custom.trim()) : type;
}
