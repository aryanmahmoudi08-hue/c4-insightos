import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

interface IntakeInsight {
  title: string;
  body: string;
  recommendation: string;
}

interface IntakeInsightsResult {
  bottlenecks: IntakeInsight[];
  double_down: IntakeInsight[];
  sampleSize?: number;
}

type Sb = { from: (table: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any -- onboarding_form isn't in the generated types yet

/** The workspace's red (bottleneck) and green (double-down) questions —
 *  its own tags once it has a question list, the built-in ones until then. */
async function taggedFor(supabase: unknown, orgId: string) {
  const { activeQuestions, taggedQuestions } = await import("./onboarding-questions");
  const { data } = await (supabase as Sb)
    .from("onboarding_form")
    .select("questions")
    .eq("org_id", orgId)
    .maybeSingle();
  return taggedQuestions(activeQuestions(data?.questions ?? null));
}

const NONE_TAGGED =
  "No questions are tagged red or green yet. Tag some on the Onboarding page, then analyze again.";

async function callClaude(sys: string, userMsg: string): Promise<IntakeInsightsResult> {
  const { askJsonText } = await import("./ai.server");
  const parsed = await askJsonText<IntakeInsightsResult>({ system: sys, user: userMsg });
  return {
    bottlenecks: Array.isArray(parsed.bottlenecks) ? parsed.bottlenecks.slice(0, 8) : [],
    double_down: Array.isArray(parsed.double_down) ? parsed.double_down.slice(0, 8) : [],
  };
}

export const analyzeIntake = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { responseId: string }) => input)
  .handler(async ({ data, context }): Promise<IntakeInsightsResult> => {
    const { supabase, userId } = context;
    const { activeOrgId } = await import("./active-workspace.server");
    const orgId = await activeOrgId(supabase, userId);
    // The caller's own client and workspace: an intake id from another
    // workspace is "not found", not read with the service role.
    const { data: row, error } = await supabase
      .from("onboarding_responses")
      .select("responses")
      .eq("id", data.responseId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (error || !row) throw new Error("Intake not found");
    const answers = (row.responses ?? {}) as Record<string, string>;
    const tagged = await taggedFor(supabase, orgId);
    if (!tagged.bottleneck.length && !tagged.doubleDown.length) throw new Error(NONE_TAGGED);

    const fmt = (qs: { key: string; label: string }[]) =>
      qs.map((q) => `Q: ${q.label}\nA: ${answers[q.key] || "(no answer)"}`).join("\n\n");

    const sys = `You analyze a single client onboarding intake for a high-ticket coaching business.
Two question groups:
1. Bottleneck questions — friction that almost stopped the sale.
2. Double-down questions — what made them buy / what converted.

For EACH group, produce 2-4 actionable insights. Quote a short phrase from the answer. End each with one specific tactical recommendation (content angle, sales script tweak, offer change, automation).

Respond ONLY with valid JSON:
{
  "bottlenecks": [{ "title": "string (max 70 chars)", "body": "string with quoted phrase + why it matters", "recommendation": "1 imperative sentence" }],
  "double_down": [{ "title": "...", "body": "...", "recommendation": "..." }]
}`;

    const userMsg = `=== Bottleneck answers ===
${fmt(tagged.bottleneck) || "(none tagged)"}

=== Double-down answers ===
${fmt(tagged.doubleDown) || "(none tagged)"}

Produce the JSON now.`;
    return callClaude(sys, userMsg);
  });

export const analyzeIntakesAggregate = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { days?: number; from?: string; to?: string }) => input ?? {})
  .handler(async ({ data, context }): Promise<IntakeInsightsResult> => {
    const { supabase, userId } = context;
    const { activeOrgId } = await import("./active-workspace.server");
    const m = { org_id: await activeOrgId(supabase, userId) };

    let fromISO: string;
    let toISO: string;
    let windowLabel: string;
    if (data?.from && data?.to) {
      fromISO = `${data.from}T00:00:00`;
      toISO = `${data.to}T23:59:59`;
      windowLabel = `${data.from} → ${data.to}`;
    } else {
      const days = data?.days ?? 30;
      fromISO = new Date(Date.now() - days * 86400e3).toISOString();
      toISO = new Date().toISOString();
      windowLabel = `last ${days} days`;
    }

    const { data: rows, error } = await supabase
      .from("onboarding_responses")
      .select("responses, created_at")
      .eq("org_id", m.org_id)
      .gte("created_at", fromISO)
      .lte("created_at", toISO);
    if (error) throw error;
    if (!rows || rows.length === 0) {
      return { bottlenecks: [], double_down: [], sampleSize: 0 };
    }
    const tagged = await taggedFor(supabase, m.org_id);
    if (!tagged.bottleneck.length && !tagged.doubleDown.length) throw new Error(NONE_TAGGED);

    const collect = (key: string) =>
      rows
        .map((r) => ((r.responses ?? {}) as Record<string, string>)[key])
        .filter(Boolean)
        .map((s) => `- ${s}`)
        .join("\n");

    const block = (qs: { key: string; label: string }[]) =>
      qs.map((q) => `--- ${q.label} ---\n${collect(q.key) || "(no answers)"}`).join("\n\n") ||
      "(none tagged)";
    const bottleneckBlock = block(tagged.bottleneck);
    const doubleDownBlock = block(tagged.doubleDown);

    const sys = `You analyze client onboarding intakes (${windowLabel}) for a high-ticket coaching business.
You will receive grouped answers across ALL clients in the window. Find PATTERNS — repeated objections, common touchpoints, recurring beliefs that shifted, content types that keep showing up.

Output two lists:
1. "bottlenecks" — the most common friction patterns we should fix (with frequency / quoted phrases that recur).
2. "double_down" — the most common winning patterns we should amplify.

Each item: title (max 70 chars), body (2-3 sentences with quoted phrases + how many clients said something similar), recommendation (1 imperative sentence — concrete content/script/offer/automation move).

3-6 items per list. Empty array if a list is genuinely empty.

Respond ONLY with valid JSON:
{
  "bottlenecks": [{ "title": "...", "body": "...", "recommendation": "..." }],
  "double_down": [{ "title": "...", "body": "...", "recommendation": "..." }]
}`;

    const userMsg = `Sample size: ${rows.length} intakes (${windowLabel}).

=== BOTTLENECK QUESTIONS ===
${bottleneckBlock}

=== DOUBLE-DOWN QUESTIONS ===
${doubleDownBlock}

Produce the JSON now.`;
    const result = await callClaude(sys, userMsg);
    return { ...result, sampleSize: rows.length };
  });
