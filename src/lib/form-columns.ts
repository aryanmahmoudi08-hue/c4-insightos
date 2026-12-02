/**
 * Leads table columns taken from the application form's own questions,
 * instead of a fixed list of eleven slots someone once mapped by hand.
 *
 * Sources, in order:
 *   1. the form definition Typeform sends on every delivery (stored on the
 *      connection) — gives the questions in the form's own order, and each
 *      one's ref and id, which is how older leads stored their answers;
 *   2. `answers_by_title` on each lead (stored since 2026-11-12) — catches
 *      questions that have since been removed from the form.
 *
 * Contact questions (name, email, phone, handle) are left out because the
 * table already has columns for them. When neither source has anything —
 * a workspace with no Typeform connection yet — the table keeps the fixed
 * qualification columns it has always had.
 */
import { normalizeFieldKey } from "./typeform-answers";

export type FormField = { id?: string; ref?: string; title?: string; type?: string };

export type FormColumn = {
  /** Stable key for React and for hiding the column. */
  key: string;
  title: string;
  /** Every key the answer may be stored under on a lead, best first. */
  refs: string[];
};

/** Question types that never carry an answer, or that have their own column. */
const SKIP_TYPES = new Set(["statement", "group", "email", "phone_number", "payment"]);
const CONTACT_TITLE =
  /^(what('| i)?s your )?(full |first |last )?(name|e-?mail( address)?|phone( number)?|mobile|instagram( handle| username)?|ig handle|handle)\??$/i;

export function isContactQuestion(field: FormField): boolean {
  if (field.type && SKIP_TYPES.has(field.type)) return true;
  const t = (field.title ?? "").trim();
  if (!t) return true;
  if (CONTACT_TITLE.test(t)) return true;
  // Typeform contact-info blocks and similar: refs like first_name / email.
  const ref = (field.ref ?? "").toLowerCase();
  return ["first_name", "last_name", "name", "full_name", "email", "phone", "handle"].includes(ref);
}

/** Typeform titles can carry recall markup ("{{field:abc}}") and markdown. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\{\{[^}]*\}\}/g, "…")
    .replace(/[*_]{1,2}([^*_]+)[*_]{1,2}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

type LeadLike = { application_data?: Record<string, unknown> | null };

const byTitleOf = (l: LeadLike) => {
  const v = l.application_data?.answers_by_title;
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
};

export function formColumns(definitions: FormField[][], leads: LeadLike[]): FormColumn[] {
  const cols: FormColumn[] = [];
  const seen = new Map<string, FormColumn>();
  const add = (field: FormField) => {
    if (isContactQuestion(field)) return;
    const title = cleanTitle(field.title ?? "");
    const k = title.toLowerCase();
    const refs = [
      field.title ?? "",
      field.ref ?? "",
      field.id ?? "",
      normalizeFieldKey(field.title ?? ""),
    ].filter(Boolean);
    const existing = seen.get(k);
    if (existing) {
      for (const r of refs) if (!existing.refs.includes(r)) existing.refs.push(r);
      return;
    }
    const col = { key: `q:${normalizeFieldKey(title) || k}`, title, refs };
    seen.set(k, col);
    cols.push(col);
  };
  for (const fields of definitions) for (const f of fields) add(f);
  for (const l of leads) {
    const t = byTitleOf(l);
    if (t) for (const title of Object.keys(t)) add({ title });
  }
  return cols;
}

/** A lead's answer to one question column, or "" when it didn't answer. */
export function answerFor(lead: LeadLike, col: FormColumn): string {
  const byTitle = byTitleOf(lead);
  const raw = lead.application_data?.raw_answers;
  const rawAnswers = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  for (const r of col.refs) {
    // Last: the narrowed slot itself — forms built with semantic refs
    // ("income", "goal") stored the answer under that key directly.
    const v = byTitle?.[r] ?? rawAnswers?.[r] ?? lead.application_data?.[r];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

/** The definition's fields, tolerating anything that isn't one. */
export function definitionFields(definition: unknown): FormField[] {
  const fields = (definition as { fields?: unknown } | null)?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.filter((f): f is FormField => !!f && typeof f === "object");
}
