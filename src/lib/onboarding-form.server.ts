import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { memberRoles } from "./comms/dialer.server";
import { exactIlike } from "./payment-client.server";
import {
  mechanismSignalsFor,
  mergeFormQuestions,
  OnboardingQuestionsSchema,
  type OnboardingQuestion,
  type OnboardingSubmission,
} from "./onboarding-questions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- onboarding_form isn't in the generated types yet
type Db = { from: (table: string) => any };
const admin = () => supabaseAdmin as unknown as Db;

const MANAGERS = ["owner", "admin", "sales_manager", "growth_ops"];

async function assertManager(orgId: string, userId: string) {
  const roles = await memberRoles(orgId, userId);
  if (!roles?.some((r) => MANAGERS.includes(r)))
    throw new Error(
      "Only owners, admins, sales managers and growth ops can change the onboarding form.",
    );
}

function newToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The private link an onboarding form posts to, made on first ask. Kept
 *  apart from the other form tokens so this URL can only ever add intakes. */
export async function onboardingFormToken(orgId: string, userId: string, rotate: boolean) {
  await assertManager(orgId, userId);
  const { data: org, error } = await supabaseAdmin
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .single();
  if (error) throw new Error(error.message);
  const settings = (org.settings ?? {}) as Record<string, unknown>;
  let token =
    typeof settings.onboarding_form_token === "string" ? settings.onboarding_form_token : "";
  if (!token || rotate) {
    token = newToken();
    const { error: upErr } = await supabaseAdmin
      .from("organizations")
      .update({ settings: { ...settings, onboarding_form_token: token } as never })
      .eq("id", orgId);
    if (upErr) throw new Error(upErr.message);
  }
  return { token };
}

export async function saveOnboardingQuestions(
  orgId: string,
  userId: string,
  questions: OnboardingQuestion[],
) {
  await assertManager(orgId, userId);
  const keys = new Set<string>();
  for (const q of questions) {
    if (keys.has(q.key)) throw new Error(`"${q.label}" is in the list twice.`);
    keys.add(q.key);
  }
  const { error } = await admin()
    .from("onboarding_form")
    .upsert(
      { org_id: orgId, questions, updated_at: new Date().toISOString() },
      { onConflict: "org_id" },
    );
  if (error) throw new Error(error.message);
  return { ok: true, count: questions.length };
}

/** Back to the built-in intake. Intakes and their answers are untouched. */
export async function resetOnboardingQuestions(orgId: string, userId: string) {
  await assertManager(orgId, userId);
  const { error } = await admin().from("onboarding_form").delete().eq("org_id", orgId);
  if (error) throw new Error(error.message);
  return { ok: true };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type RecordOutcome =
  | { ok: true; intakeId: string; clientId: string | null; questionsAdded: number }
  | { ok: true; duplicate: true }
  | { ok: true; synced: true; questionsAdded: number };

/**
 * One delivery from a connected onboarding form: pull in any questions the
 * workspace doesn't have yet, then save the answers as an intake, linked to
 * the mentee whose client record has the same email (nobody is invented).
 */
export async function recordOnboardingSubmission(
  orgId: string,
  s: OnboardingSubmission,
  db: Db = admin(),
): Promise<RecordOutcome> {
  const { data: row, error: rowErr } = await db
    .from("onboarding_form")
    .select("questions")
    .eq("org_id", orgId)
    .maybeSingle();
  if (rowErr) throw new Error(`Question lookup failed: ${rowErr.message}`);
  const saved = row ? OnboardingQuestionsSchema.safeParse(row.questions) : null;
  const current = saved?.success && saved.data.length ? saved.data : null;
  const { questions, added } = mergeFormQuestions(current, s.questionTitles);
  if (added > 0 || row) {
    const { error } = await db.from("onboarding_form").upsert(
      {
        org_id: orgId,
        questions,
        source: s.source,
        last_received_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "org_id" },
    );
    if (error) throw new Error(`Question save failed: ${error.message}`);
  }

  if (s.partial || !Object.keys(s.answers).length)
    return { ok: true, synced: true, questionsAdded: added };

  if (s.submissionId) {
    // Typeform retries until it gets a 2xx; the same mentee isn't saved twice.
    const { data: dup } = await db
      .from("onboarding_responses")
      .select("id")
      .eq("org_id", orgId)
      .eq("responses->>_submission_id", s.submissionId)
      .limit(1);
    if (dup?.length) return { ok: true, duplicate: true };
  }

  const email = s.email ?? Object.values(s.answers).find((v) => EMAIL.test(v.trim())) ?? null;
  let clientId: string | null = null;
  if (email) {
    const { data: client } = await db
      .from("clients")
      .select("id")
      .eq("org_id", orgId)
      .ilike("email", exactIlike(email))
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    clientId = client?.id ?? null;
  }

  const responses = {
    ...s.answers,
    ...(s.submissionId ? { _submission_id: s.submissionId } : {}),
  };
  const { data: intake, error } = await db
    .from("onboarding_responses")
    .insert({
      org_id: orgId,
      client_id: clientId,
      responses,
      mechanism_signals: mechanismSignalsFor(s.answers),
      submitted_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error) throw new Error(`Intake save failed: ${error.message}`);

  await db.from("events").insert({
    org_id: orgId,
    event_type: "onboarding.submitted",
    subject_type: "onboarding_response",
    subject_id: intake.id,
    payload: { client_id: clientId, source: s.source },
  });
  return { ok: true, intakeId: intake.id, clientId, questionsAdded: added };
}
