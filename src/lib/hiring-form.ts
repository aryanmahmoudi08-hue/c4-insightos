/**
 * Turning a hiring-form submission into an applicant.
 *
 * Two senders post to /api/public/hiring-form:
 *   - Typeform, as a webhook: { form_response: {...} }
 *   - a Google Form, through the Apps Script shown on the Hiring page:
 *     { responses: { "<question>": "<answer>" | ["a", "b"] }, submission_id }
 *
 * Every answer is kept under its question, exactly as asked, so the Hiring
 * page can filter on any of them. Name, email, phone, role, region and a
 * Loom link are picked out by question wording (and, for Typeform, by
 * question type) — nothing is scored or guessed beyond that.
 */
import { indexTypeformAnswers } from "./typeform-answers";
import { HIRING_REGIONS } from "./hiring.functions";

export type HiringSubmission = {
  answers: Record<string, string>;
  email: string | null;
  phone: string | null;
  /** Stable id from the sender, to drop duplicate deliveries. */
  submissionId: string | null;
  source: "typeform" | "google_form" | "form";
};

const str = (v: unknown): string =>
  Array.isArray(v)
    ? v.map(str).filter(Boolean).join(", ")
    : v == null
      ? ""
      : typeof v === "object"
        ? ""
        : String(v).trim();

export function parseHiringSubmission(body: unknown): HiringSubmission | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.form_response && typeof b.form_response === "object") {
    const idx = indexTypeformAnswers(b.form_response);
    const token = (b.form_response as { token?: unknown }).token;
    return {
      answers: idx.answersByTitle,
      email: idx.typedEmail || null,
      phone: idx.typedPhone || null,
      submissionId: typeof token === "string" ? `typeform:${token}` : null,
      source: "typeform",
    };
  }
  const raw = b.responses && typeof b.responses === "object" ? b.responses : null;
  if (!raw) return null;
  const answers: Record<string, string> = {};
  for (const [q, v] of Object.entries(raw as Record<string, unknown>)) {
    const title = q.trim().slice(0, 300);
    const value = str(v).slice(0, 4000);
    if (title && value) answers[title] = value;
  }
  const sid = str(b.submission_id);
  return {
    answers,
    email: null,
    phone: null,
    submissionId: sid ? `google:${sid}` : null,
    source: sid || b.source === "google_form" ? "google_form" : "form",
  };
}

type Match = (title: string) => boolean;
const by =
  (re: RegExp): Match =>
  (t) =>
    re.test(t);

function find(answers: Record<string, string>, ...tests: Match[]): string | null {
  for (const test of tests)
    for (const [q, a] of Object.entries(answers)) if (test(q.toLowerCase()) && a) return a;
  return null;
}

const ROLE_WORDS: [RegExp, "closer" | "setter" | "dialer"][] = [
  [/\bclos(er|ing)\b/i, "closer"],
  [/\b(dial(er|ing)|inbound|cold call)/i, "dialer"],
  [/\b(sett(er|ing)|appointment|dm)\b/i, "setter"],
];

export type ApplicantDraft = {
  full_name: string;
  email: string | null;
  phone: string | null;
  role_applied: "closer" | "setter" | "dialer";
  region: string | null;
  loom_url: string | null;
  years_experience: number | null;
};

export function applicantFromSubmission(s: HiringSubmission): ApplicantDraft {
  const a = s.answers;
  const first = find(a, by(/^(what('| i)?s )?your first name|^first name/));
  const last = find(a, by(/^(what('| i)?s )?your last name|^last name|surname/));
  const full =
    [first, last].filter(Boolean).join(" ") ||
    find(a, by(/full name/), by(/^(what('| i)?s )?your name\??$/), by(/^name\??$/), by(/\bname\b/));
  const email =
    s.email ??
    find(a, by(/e-?mail/)) ??
    Object.values(a).find((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) ??
    null;
  const phone = s.phone ?? find(a, by(/phone|mobile|whatsapp|cell/));

  const roleAnswer = find(a, by(/role|position|applying for|which (job|seat)/)) ?? "";
  const role = ROLE_WORDS.find(([re]) => re.test(roleAnswer))?.[1] ?? "setter";

  const regionAnswer =
    find(a, by(/region|where are you (based|located)|location|country|time ?zone/)) ?? "";
  const region =
    HIRING_REGIONS.find((r) => regionAnswer.toLowerCase().includes(r.toLowerCase())) ?? null;

  const loom =
    Object.values(a)
      .join(" ")
      .match(/https?:\/\/(www\.)?loom\.com\/(share|embed)\/[A-Za-z0-9]+/)?.[0] ?? null;

  const yearsAnswer = find(a, by(/years? (of )?(sales )?experience|how long have you been/));
  const years = yearsAnswer ? Number(/(\d+(\.\d+)?)/.exec(yearsAnswer)?.[1]) : NaN;

  return {
    full_name: (full ?? "").slice(0, 255) || email || "Unnamed applicant",
    email: email ? email.slice(0, 255) : null,
    phone: phone ? phone.slice(0, 60) : null,
    role_applied: role,
    region,
    loom_url: loom,
    years_experience: Number.isFinite(years) && years >= 0 && years <= 80 ? years : null,
  };
}

/** Questions across applicants, most-answered first — for the answer filter. */
export function questionsOf(rows: { responses?: unknown }[]): string[] {
  const n = new Map<string, number>();
  for (const r of rows) {
    const resp = r.responses && typeof r.responses === "object" ? r.responses : {};
    for (const [q, v] of Object.entries(resp as Record<string, unknown>))
      if (!q.startsWith("_") && str(v)) n.set(q, (n.get(q) ?? 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([q]) => q);
}

/** Distinct answers to one question, most common first. */
export function answersTo(rows: { responses?: unknown }[], question: string): string[] {
  const n = new Map<string, number>();
  for (const r of rows) {
    const v = str((r.responses as Record<string, unknown> | null)?.[question]);
    if (v) n.set(v, (n.get(v) ?? 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

export const answerOf = (row: { responses?: unknown }, question: string) =>
  str((row.responses as Record<string, unknown> | null)?.[question]);
