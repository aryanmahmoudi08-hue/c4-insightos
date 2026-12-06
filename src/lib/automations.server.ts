/**
 * Running automations. The scheduler calls processAutomations every minute:
 * for each recipe a workspace has turned on, start a run for whatever it
 * follows (Call reminders: each booked call), then for each run decide every
 * step that hasn't happened yet (automations.ts says wait, send or skip) and
 * record what happened in automation_step_sends.
 *
 * A step is claimed by inserting its row before anything is sent, so two
 * ticks can't both send it. Texts and emails go through the same functions a
 * rep's do (sendTextToLead, sendWorkspaceEmail): opt-outs, unsubscribes,
 * bounces, Sendblue's first-text rules and sending hours all still apply, and
 * every send lands in the lead's thread marked with the automation's name.
 *
 * Every function takes the database client first so the integration tests run
 * it against a throwaway database, with the providers faked.
 */
import { parseStoredSettings } from "./workspace-settings.functions";
import { MANAGER_ROLES } from "./lead-claims";
import { allRoles } from "./permissions";
import {
  FIELDS,
  RECIPE_INFO,
  RECIPES,
  callVars,
  isConfirmReply,
  renderTemplate,
  stepDecision,
  stepProblems,
  type Recipe,
  type Step,
} from "./automations";
import { sendTextToLead } from "./comms/lead-text.server";
import { sendblueSend, type SendResult } from "./comms/sendblue.server";
import { sendWorkspaceEmail, type Send } from "./comms/lead-email.server";
import { resendSend } from "./comms/resend.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- automation tables are ahead of the generated types
type Db = any;

export type Providers = {
  sendblue?: (i: { to: string; content: string; fromNumber: string }) => Promise<SendResult>;
  resend?: Send;
};

/** How far ahead runs start for calls booked before the recipe was turned on. */
const LOOKAHEAD_MS = 8 * 24 * 3600_000;

type AutomationRow = {
  id: string;
  org_id: string;
  recipe: Recipe;
  enabled: boolean;
  steps: Step[] | null;
  enabled_at: string | null;
};

export function effectiveSteps(recipe: Recipe, stored: unknown): Step[] {
  return Array.isArray(stored) && stored.length
    ? (stored as Step[])
    : RECIPE_INFO[recipe].defaultSteps;
}

async function rolesIn(db: Db, orgId: string, userId: string) {
  const { data } = await db
    .from("memberships")
    .select("role, additional_roles")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ? allRoles(data.role, data.additional_roles) : null;
}

async function assertManager(db: Db, orgId: string, userId: string) {
  const roles = await rolesIn(db, orgId, userId);
  if (!roles?.some((r) => (MANAGER_ROLES as readonly string[]).includes(r)))
    throw new Error("Only owners, admins and managers can change automations.");
}

/* Running ---------------------------------------------------------------- */

async function workspaceContext(db: Db, orgId: string) {
  const { data: org } = await db
    .from("organizations")
    .select("name, settings")
    .eq("id", orgId)
    .maybeSingle();
  const s = parseStoredSettings((org?.settings ?? {}) as Record<string, unknown>);
  return { businessName: (org?.name as string | null) ?? null, timeZone: s.notifications.timeZone };
}

type RunRow = {
  id: string;
  lead_id: string;
  call_id: string;
  calls: {
    id: string;
    scheduled_for: string | null;
    status: string;
    cancelled: boolean;
    created_at: string;
    closer_name: string | null;
    meeting_link: string | null;
    lead_email: string | null;
  } | null;
  leads: { full_name: string | null; email: string | null } | null;
};

async function finishRun(db: Db, runId: string, status: "done" | "stopped", reason?: string) {
  await db
    .from("automation_runs")
    .update({ status, stop_reason: reason ?? null, finished_at: new Date().toISOString() })
    .eq("id", runId)
    .eq("status", "active");
}

async function record(
  db: Db,
  row: { org_id: string; run_id: string; step_id: string; channel: string },
  outcome: "skipped" | "sending",
  reason?: string,
): Promise<string | null> {
  const { data, error } = await db
    .from("automation_step_sends")
    .insert({ ...row, outcome, reason: reason ?? null })
    .select("id")
    .single();
  if (error?.code === "23505") return null; // another tick has it
  if (error) throw new Error(error.message);
  return data.id as string;
}

async function runCallReminders(
  db: Db,
  auto: AutomationRow,
  now: Date,
  providers: Providers,
): Promise<{ sent: number; skipped: number; failed: number }> {
  const counts = { sent: 0, skipped: 0, failed: 0 };
  const steps = effectiveSteps("call_reminders", auto.steps);
  const enabledAt = new Date(auto.enabled_at ?? now).toISOString();
  const nowIso = now.toISOString();

  // Start a run for each booked call still ahead: every one booked since the
  // recipe was turned on, and the ones coming up soon that were booked before.
  const { data: calls, error } = await db
    .from("calls")
    .select("id, lead_id")
    .eq("org_id", auto.org_id)
    .eq("status", "booked")
    .eq("cancelled", false)
    .not("lead_id", "is", null)
    .gt("scheduled_for", nowIso)
    .or(
      `created_at.gte.${enabledAt},scheduled_for.lte.${new Date(now.getTime() + LOOKAHEAD_MS).toISOString()}`,
    )
    .limit(500);
  if (error) throw new Error(error.message);
  const newRuns = ((calls ?? []) as Array<{ id: string; lead_id: string }>).map((c) => ({
    org_id: auto.org_id,
    automation_id: auto.id,
    lead_id: c.lead_id,
    call_id: c.id,
  }));
  if (newRuns.length)
    await db
      .from("automation_runs")
      .upsert(newRuns, { onConflict: "automation_id,call_id", ignoreDuplicates: true });

  const { data: runRows } = await db
    .from("automation_runs")
    .select(
      "id, lead_id, call_id, calls(id, scheduled_for, status, cancelled, created_at, closer_name, meeting_link, lead_email), leads(full_name, email)",
    )
    .eq("automation_id", auto.id)
    .eq("status", "active")
    .limit(500);
  const runs = (runRows ?? []) as RunRow[];
  if (!runs.length) return counts;

  const { data: doneRows } = await db
    .from("automation_step_sends")
    .select("run_id, step_id")
    .in(
      "run_id",
      runs.map((r) => r.id),
    );
  const done = new Set(
    ((doneRows ?? []) as Array<{ run_id: string; step_id: string }>).map(
      (d) => `${d.run_id}:${d.step_id}`,
    ),
  );
  const ws = await workspaceContext(db, auto.org_id);
  const meta = {
    source: "automation",
    automation_id: auto.id,
    automation: RECIPE_INFO.call_reminders.name,
  };

  for (const run of runs) {
    const call = run.calls;
    if (!call || call.cancelled) {
      await finishRun(db, run.id, "stopped", "Call cancelled");
      continue;
    }
    if (!call.scheduled_for || new Date(call.scheduled_for) <= now) {
      // Whatever never went out had its moment pass.
      for (const s of steps)
        if (!done.has(`${run.id}:${s.id}`))
          await record(
            db,
            { org_id: auto.org_id, run_id: run.id, step_id: s.id, channel: s.channel },
            "skipped",
            "The call had already started.",
          );
      await finishRun(db, run.id, "done");
      continue;
    }
    if (call.status !== "booked") {
      await finishRun(db, run.id, "stopped", `Call is ${call.status.replace(/_/g, " ")}`);
      continue;
    }

    const vars = callVars({
      leadName: run.leads?.full_name ?? null,
      businessName: ws.businessName,
      closerName: call.closer_name,
      meetingLink: call.meeting_link,
      scheduledFor: call.scheduled_for,
      timeZone: ws.timeZone,
    });
    let pending = 0;
    for (const step of steps) {
      if (done.has(`${run.id}:${step.id}`)) continue;
      const key = { org_id: auto.org_id, run_id: run.id, step_id: step.id, channel: step.channel };
      const d = stepDecision(step, {
        now,
        triggerAt: call.created_at,
        callAt: call.scheduled_for,
        enabledAt,
      });
      if (d.do === "wait") {
        pending++;
        continue;
      }
      if (d.do === "skip") {
        if (await record(db, key, "skipped", d.reason)) counts.skipped++;
        continue;
      }
      const body = renderTemplate(step.body, vars);
      const subject = renderTemplate(step.subject ?? "", vars);
      const missing = [...new Set([...body.missing, ...subject.missing])];
      if (missing.length) {
        const what = FIELDS[missing[0] as keyof typeof FIELDS] ?? missing[0];
        const reason =
          missing[0] === "call_day" || missing[0] === "call_time"
            ? "Set the business time zone in Settings: the message uses the call's time."
            : `Nothing to fill {${missing[0]}} (${what.toLowerCase()}) for this call.`;
        if (await record(db, key, "skipped", reason)) counts.skipped++;
        continue;
      }
      const claim = await record(db, key, "sending");
      if (!claim) continue;

      let outcome: "sent" | "skipped" | "failed" = "sent";
      let reason: string | null = null;
      let messageId: string | null = null;
      if (step.channel === "sms") {
        const r = await sendTextToLead(
          {
            orgId: auto.org_id,
            leadId: run.lead_id,
            body: body.text,
            metadata: { ...meta, step_id: step.id },
          },
          providers.sendblue ?? sendblueSend,
          now,
        );
        if (r.ok) messageId = r.messageId;
        else if (r.retry) {
          // Quiet hours or the line's cap: give it back and try next tick.
          await db.from("automation_step_sends").delete().eq("id", claim);
          pending++;
          continue;
        } else {
          outcome = r.reason.startsWith("Sendblue didn't send") ? "failed" : "skipped";
          reason = r.reason;
        }
      } else {
        try {
          const r = await sendWorkspaceEmail(
            db,
            {
              orgId: auto.org_id,
              to: run.leads?.email ?? call.lead_email ?? "",
              subject: subject.text,
              body: body.text,
              leadId: run.lead_id,
              senderName: ws.businessName,
              source: "automation",
              metadata: { ...meta, step_id: step.id },
              idempotencyKey: `automation:${run.id}:${step.id}`,
            },
            providers.resend ?? resendSend,
          );
          messageId = r.messageId;
        } catch (err) {
          reason = err instanceof Error ? err.message : String(err);
          outcome = reason.startsWith("Resend didn't send") ? "failed" : "skipped";
        }
      }
      await db
        .from("automation_step_sends")
        .update({ outcome, reason, message_id: messageId, updated_at: new Date().toISOString() })
        .eq("id", claim);
      counts[outcome]++;
    }
    if (!pending) await finishRun(db, run.id, "done");
  }
  return counts;
}

/** One scheduler pass over every workspace's enabled automations. */
export async function processAutomations(
  db: Db,
  now: Date = new Date(),
  providers: Providers = {},
): Promise<{ sent: number; skipped: number; failed: number; errors: string[] }> {
  const total = { sent: 0, skipped: 0, failed: 0, errors: [] as string[] };
  const { data, error } = await db
    .from("automations")
    .select("id, org_id, recipe, enabled, steps, enabled_at")
    .eq("enabled", true);
  if (error) throw new Error(error.message);
  for (const auto of (data ?? []) as AutomationRow[]) {
    try {
      if (auto.recipe === "call_reminders") {
        const c = await runCallReminders(db, auto, now, providers);
        total.sent += c.sent;
        total.skipped += c.skipped;
        total.failed += c.failed;
      }
    } catch (err) {
      total.errors.push(
        `${auto.org_id}/${auto.recipe}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return total;
}

/* A reply that confirms ----------------------------------------------- */

/**
 * The lead texted back "C" (or yes / confirm). If Call reminders texted them
 * about a call still ahead, that call is now confirmed, the same as a rep
 * marking it, and #calls-confirmed hears about it. Returns the call confirmed.
 */
export async function confirmFromReply(
  db: Db,
  input: { orgId: string; leadId: string; body: string | null },
  now: Date = new Date(),
): Promise<string | null> {
  if (!isConfirmReply(input.body)) return null;
  const { data: runs } = await db
    .from("automation_runs")
    .select(
      "id, call_id, calls(scheduled_for, status, cancelled), automation_step_sends(channel, outcome)",
    )
    .eq("org_id", input.orgId)
    .eq("lead_id", input.leadId);
  const candidates = (
    (runs ?? []) as Array<{
      call_id: string | null;
      calls: { scheduled_for: string | null; status: string; cancelled: boolean } | null;
      automation_step_sends: Array<{ channel: string; outcome: string }> | null;
    }>
  )
    .filter(
      (r) =>
        r.call_id &&
        r.calls &&
        !r.calls.cancelled &&
        r.calls.status === "booked" &&
        r.calls.scheduled_for &&
        new Date(r.calls.scheduled_for) > now &&
        (r.automation_step_sends ?? []).some((s) => s.channel === "sms" && s.outcome === "sent"),
    )
    .sort((a, b) => a.calls!.scheduled_for!.localeCompare(b.calls!.scheduled_for!));
  const target = candidates[0];
  if (!target?.call_id) return null;

  const { data: existing } = await db
    .from("call_confirmations")
    .select("overall_status")
    .eq("call_id", target.call_id)
    .maybeSingle();
  if (existing && ["confirmed", "cancelled", "rescheduled"].includes(existing.overall_status))
    return null;
  const at = now.toISOString();
  const { error } = await db.from("call_confirmations").upsert(
    {
      call_id: target.call_id,
      org_id: input.orgId,
      overall_status: "confirmed",
      confirmed_at: at,
      updated_at: at,
    },
    { onConflict: "call_id" },
  );
  if (error) throw new Error(error.message);

  try {
    const [{ callPayload }, { fireOnce, loadNotificationSettings }] = await Promise.all([
      import("./event-emitters.server"),
      import("./notify.server"),
    ]);
    const built = await callPayload(input.orgId, target.call_id);
    if (built) {
      const settings = await loadNotificationSettings(input.orgId);
      await fireOnce(
        input.orgId,
        "call.confirmed",
        `${target.call_id}:${built.call.scheduled_for ?? ""}`,
        { type: "call", id: target.call_id },
        {
          ...built.payload,
          touchpoint: "reply",
          touchpoint_label: "Replied to the reminder text",
          time_zone: settings.timeZone || null,
        },
      );
    }
  } catch (err) {
    console.error("confirmFromReply notify:", err);
  }
  return target.call_id;
}

/* The Automations page ------------------------------------------------ */

export async function listAutomations(db: Db, orgId: string, userId: string, now = new Date()) {
  const roles = await rolesIn(db, orgId, userId);
  if (!roles) throw new Error("Forbidden");
  const canEdit = roles.some((r) => (MANAGER_ROLES as readonly string[]).includes(r));
  const since = new Date(now.getTime() - 30 * 86400_000).toISOString();

  const [{ data: rows }, { data: line }, { data: domain }] = await Promise.all([
    db
      .from("automations")
      .select("id, recipe, enabled, steps, enabled_at, enabled_by, updated_at")
      .eq("org_id", orgId),
    db
      .from("crm_communication_accounts")
      .select("id")
      .eq("org_id", orgId)
      .eq("provider", "sendblue")
      .eq("connection_status", "connected")
      .limit(1),
    db
      .from("crm_communication_accounts")
      .select("id")
      .eq("org_id", orgId)
      .eq("provider", "resend")
      .eq("connection_status", "connected")
      .limit(1),
  ]);
  const stored = new Map(
    ((rows ?? []) as Array<AutomationRow & { enabled_by: string | null }>).map((r) => [
      r.recipe,
      r,
    ]),
  );

  const out = [];
  for (const recipe of RECIPES) {
    const row = stored.get(recipe);
    let stats = { sent: 0, skipped: 0, failed: 0, confirmed: 0, active: 0 };
    let recent: Array<{
      at: string;
      leadId: string;
      leadName: string;
      stepId: string;
      channel: string;
      outcome: string;
      reason: string | null;
    }> = [];
    if (row) {
      const { data: sends } = await db
        .from("automation_step_sends")
        .select(
          "created_at, step_id, channel, outcome, reason, automation_runs!inner(automation_id, lead_id, call_id, leads(full_name))",
        )
        .eq("org_id", orgId)
        .eq("automation_runs.automation_id", row.id)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1000);
      const list = (sends ?? []) as Array<{
        created_at: string;
        step_id: string;
        channel: string;
        outcome: string;
        reason: string | null;
        automation_runs: {
          lead_id: string;
          call_id: string | null;
          leads: { full_name: string | null } | null;
        };
      }>;
      for (const s of list)
        if (s.outcome === "sent" || s.outcome === "skipped" || s.outcome === "failed")
          stats[s.outcome]++;
      recent = list.slice(0, 25).map((s) => ({
        at: s.created_at,
        leadId: s.automation_runs.lead_id,
        leadName: s.automation_runs.leads?.full_name || "Unnamed lead",
        stepId: s.step_id,
        channel: s.channel,
        outcome: s.outcome,
        reason: s.reason,
      }));
      const { count: active } = await db
        .from("automation_runs")
        .select("id", { count: "exact", head: true })
        .eq("automation_id", row.id)
        .eq("status", "active");
      // Calls confirmed by a reply, among the calls this recipe texted.
      const callIds = [
        ...new Set(
          list
            .filter((s) => s.channel === "sms" && s.outcome === "sent")
            .map((s) => s.automation_runs.call_id),
        ),
      ].filter(Boolean);
      let confirmed = 0;
      if (callIds.length) {
        const { data: conf } = await db
          .from("call_confirmations")
          .select("call_id")
          .in("call_id", callIds.slice(0, 500))
          .eq("overall_status", "confirmed");
        confirmed = (conf ?? []).length;
      }
      stats = { ...stats, confirmed, active: active ?? 0 };
    }
    out.push({
      recipe,
      ...RECIPE_INFO[recipe],
      defaultSteps: RECIPE_INFO[recipe].defaultSteps,
      enabled: !!row?.enabled,
      enabledAt: row?.enabled_at ?? null,
      steps: effectiveSteps(recipe, row?.steps),
      stats,
      recent,
    });
  }
  return { automations: out, canEdit, channels: { sms: !!line?.length, email: !!domain?.length } };
}

async function upsertAutomation(
  db: Db,
  orgId: string,
  recipe: Recipe,
  patch: Record<string, unknown>,
) {
  const { error } = await db
    .from("automations")
    .upsert(
      { org_id: orgId, recipe, ...patch, updated_at: new Date().toISOString() },
      { onConflict: "org_id,recipe" },
    );
  if (error) throw new Error(error.message);
}

export async function saveAutomationSteps(
  db: Db,
  input: { orgId: string; userId: string; recipe: Recipe; steps: Step[] },
) {
  await assertManager(db, input.orgId, input.userId);
  const steps = input.steps.map((s) => ({
    id: s.id,
    channel: s.channel,
    when:
      s.when.kind === "on_trigger"
        ? { kind: "on_trigger" }
        : { kind: "before_call", minutes: s.when.minutes },
    ...(s.channel === "email" ? { subject: (s.subject ?? "").trim() } : {}),
    body: s.body.trim(),
  })) as Step[];
  if (!steps.length) throw new Error("Keep at least one step, or turn the automation off.");
  const problems = stepProblems(steps);
  if (problems.length) throw new Error(problems[0]);
  await upsertAutomation(db, input.orgId, input.recipe, { steps, updated_by: input.userId });
}

export async function setAutomationEnabled(
  db: Db,
  input: { orgId: string; userId: string; recipe: Recipe; enabled: boolean },
  now: Date = new Date(),
) {
  await assertManager(db, input.orgId, input.userId);
  const { data: row } = await db
    .from("automations")
    .select("steps")
    .eq("org_id", input.orgId)
    .eq("recipe", input.recipe)
    .maybeSingle();
  await upsertAutomation(db, input.orgId, input.recipe, {
    enabled: input.enabled,
    updated_by: input.userId,
    ...(input.enabled
      ? {
          enabled_at: now.toISOString(),
          enabled_by: input.userId,
          steps: effectiveSteps(input.recipe, row?.steps),
        }
      : {}),
  });
}
