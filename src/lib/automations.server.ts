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
  NO_SHOW_MAX_LOG_DELAY_MS,
  RECIPE_INFO,
  RECIPES,
  callVars,
  formatAmount,
  isConfirmReply,
  renderTemplate,
  stepDecision,
  stepProblems,
  type Recipe,
  type Step,
  type Vars,
} from "./automations";
import { normalizeEmail } from "./comms/email-rules";
import { leadByEmail } from "./comms/resend-webhook.server";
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
  return {
    businessName: (org?.name as string | null) ?? null,
    timeZone: s.notifications.timeZone,
    bookingLink: s.scheduling.calendlyUrl || null,
  };
}
type Ws = Awaited<ReturnType<typeof workspaceContext>>;

/** Something a recipe follows: a call, an application, a payment, a client. */
type Subject = {
  subject_key: string;
  lead_id: string;
  trigger_at: string;
  call_id?: string | null;
  payment_id?: string | null;
  client_id?: string | null;
};

type RunRow = {
  id: string;
  lead_id: string;
  call_id: string | null;
  payment_id: string | null;
  client_id: string | null;
  trigger_at: string | null;
  started_at: string;
  calls: {
    scheduled_for: string | null;
    status: string;
    cancelled: boolean;
    created_at: string;
    closer_name: string | null;
    meeting_link: string | null;
    lead_email: string | null;
  } | null;
  leads: {
    full_name: string | null;
    email: string | null;
    claim_worked_at: string | null;
  } | null;
  payments: {
    status: string;
    amount_cents: number;
    currency: string | null;
    original_amount_cents: number | null;
    original_currency: string | null;
    product_name: string | null;
    client_id: string | null;
    raw: { email?: string | null } | null;
  } | null;
  clients: { email: string | null; offer_name: string | null } | null;
};

/** Where a run stands this tick: go on with these fields, or finish. */
type RunState =
  | {
      go: true;
      triggerAt: string;
      callAt: string | null;
      vars: Vars;
      email: string | null;
      beforeOnReason?: string;
      /** Texts are skipped with this reason (the team already reached out). */
      skipSms?: string;
    }
  | { go: false; status: "done" | "stopped"; reason?: string; skipRest?: string };

const RUN_SELECT =
  "id, lead_id, call_id, payment_id, client_id, trigger_at, started_at, calls(scheduled_for, status, cancelled, created_at, closer_name, meeting_link, lead_email), leads(full_name, email, claim_worked_at), payments(status, amount_cents, currency, original_amount_cents, original_currency, product_name, client_id, raw), clients(email, offer_name)";

const baseVars = (run: RunRow, ws: Ws): Vars => ({
  ...callVars({
    leadName: run.leads?.full_name ?? null,
    businessName: ws.businessName,
    closerName: null,
    meetingLink: null,
    scheduledFor: null,
    timeZone: ws.timeZone,
  }),
  booking_link: ws.bookingLink,
});

/** Oldest first is fine: the window is bounded and runs are unique per subject. */
function since(auto: AutomationRow, now: Date) {
  const on = new Date(auto.enabled_at ?? now).getTime();
  return new Date(Math.max(on, now.getTime() - LOOKAHEAD_MS)).toISOString();
}

async function leadForEmail(db: Db, orgId: string, email: string | null | undefined) {
  const e = normalizeEmail(email);
  return e ? leadByEmail(db, orgId, e) : null;
}

/** Every thread of the lead's, for the reply and reached-out checks. */
async function leadThreadIds(db: Db, orgId: string, leadId: string): Promise<string[]> {
  const { data } = await db
    .from("crm_communication_threads")
    .select("id")
    .eq("org_id", orgId)
    .eq("legacy_lead_id", leadId);
  return ((data ?? []) as Array<{ id: string }>).map((t) => t.id);
}

/**
 * Since `since`: did they reply (any inbound message on their threads), and
 * did someone on the team reach out (a text or email a person sent, or a
 * dial). Automated sends have no created_by, so they don't count as the team.
 */
async function threadActivity(
  db: Db,
  orgId: string,
  leadId: string,
  since: string,
): Promise<{ replied: boolean; teamReached: boolean }> {
  const threads = await leadThreadIds(db, orgId, leadId);
  let replied = false;
  let teamReached = false;
  if (threads.length) {
    const { data: msgs } = await db
      .from("crm_communication_messages")
      .select("direction, created_by, created_at")
      .in("thread_id", threads)
      .gte("created_at", since)
      .limit(200);
    const list = (msgs ?? []) as Array<{ direction: string; created_by: string | null }>;
    replied = list.some((m) => m.direction === "inbound");
    teamReached = list.some((m) => m.direction === "outbound" && !!m.created_by);
  }
  return { replied, teamReached };
}

async function hasDialed(db: Db, orgId: string, leadId: string, since: string | null) {
  let q = db
    .from("crm_call_sessions")
    .select("id")
    .eq("org_id", orgId)
    .eq("legacy_lead_id", leadId);
  if (since) q = q.gte("created_at", since);
  const { data } = await q.limit(1);
  return !!data?.length;
}

/* Call reminders ---------------------------------------------------- */

async function discoverCalls(db: Db, auto: AutomationRow, now: Date): Promise<Subject[]> {
  const enabledAt = new Date(auto.enabled_at ?? now).toISOString();
  // Every call booked since the recipe was turned on, and the ones coming up
  // soon that were booked before (they get the reminders still ahead).
  const { data, error } = await db
    .from("calls")
    .select("id, lead_id, created_at")
    .eq("org_id", auto.org_id)
    .eq("status", "booked")
    .eq("cancelled", false)
    .not("lead_id", "is", null)
    .gt("scheduled_for", now.toISOString())
    .or(
      `created_at.gte.${enabledAt},scheduled_for.lte.${new Date(now.getTime() + LOOKAHEAD_MS).toISOString()}`,
    )
    .limit(500);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ id: string; lead_id: string; created_at: string }>).map((c) => ({
    subject_key: `call:${c.id}`,
    lead_id: c.lead_id,
    call_id: c.id,
    trigger_at: c.created_at,
  }));
}

async function callState(_db: Db, run: RunRow, ws: Ws, now: Date): Promise<RunState> {
  const call = run.calls;
  if (!call || call.cancelled) return { go: false, status: "stopped", reason: "Call cancelled" };
  if (!call.scheduled_for || new Date(call.scheduled_for) <= now)
    return { go: false, status: "done", skipRest: "The call had already started." };
  if (call.status !== "booked")
    return { go: false, status: "stopped", reason: `Call is ${call.status.replace(/_/g, " ")}` };
  return {
    go: true,
    triggerAt: call.created_at,
    callAt: call.scheduled_for,
    email: run.leads?.email ?? call.lead_email,
    beforeOnReason: "Booked before this automation was turned on.",
    vars: {
      ...callVars({
        leadName: run.leads?.full_name ?? null,
        businessName: ws.businessName,
        closerName: call.closer_name,
        meetingLink: call.meeting_link,
        scheduledFor: call.scheduled_for,
        timeZone: ws.timeZone,
      }),
      booking_link: ws.bookingLink,
    },
  };
}

/* Applied, not booked ---------------------------------------------- */

async function discoverApplications(db: Db, auto: AutomationRow, now: Date): Promise<Subject[]> {
  const { data, error } = await db
    .from("leads")
    .select("id, created_at, application_data, application_partial")
    .eq("org_id", auto.org_id)
    .gte("created_at", since(auto, now))
    .lte("created_at", now.toISOString())
    .limit(500);
  if (error) throw new Error(error.message);
  return (
    (data ?? []) as Array<{
      id: string;
      created_at: string;
      application_data: unknown;
      application_partial: boolean | null;
    }>
  )
    .filter(
      (l) =>
        !l.application_partial &&
        !!l.application_data &&
        typeof l.application_data === "object" &&
        Object.keys(l.application_data as object).length > 0,
    )
    .map((l) => ({ subject_key: `lead:${l.id}`, lead_id: l.id, trigger_at: l.created_at }));
}

async function applicationState(db: Db, orgId: string, run: RunRow, ws: Ws): Promise<RunState> {
  const triggerAt = run.trigger_at ?? run.started_at;
  const { data: byId } = await db
    .from("calls")
    .select("id")
    .eq("org_id", orgId)
    .eq("lead_id", run.lead_id)
    .limit(1);
  let booked = !!byId?.length;
  const email = normalizeEmail(run.leads?.email);
  if (!booked && email) {
    const { data: byEmail } = await db
      .from("calls")
      .select("id")
      .eq("org_id", orgId)
      .ilike(
        "lead_email",
        email.replace(/[\\%_]/g, (c) => `\\${c}`),
      )
      .limit(1);
    booked = !!byEmail?.length;
  }
  if (booked) return { go: false, status: "stopped", reason: "They booked a call" };

  const activity = await threadActivity(db, orgId, run.lead_id, triggerAt);
  if (activity.replied) return { go: false, status: "stopped", reason: "They replied" };
  const teamReached =
    !!run.leads?.claim_worked_at ||
    activity.teamReached ||
    (await hasDialed(db, orgId, run.lead_id, null));
  return {
    go: true,
    triggerAt,
    callAt: null,
    email: run.leads?.email ?? null,
    vars: baseVars(run, ws),
    skipSms: teamReached ? "Someone on the team already reached out." : undefined,
  };
}

/* Payment failed, and welcome ---------------------------------------- */

const paymentVars = (run: RunRow, ws: Ws): Vars => {
  const p = run.payments;
  return {
    ...baseVars(run, ws),
    amount: p
      ? formatAmount(p.original_amount_cents ?? p.amount_cents, p.original_currency ?? p.currency)
      : null,
    offer_name: run.clients?.offer_name?.trim() || p?.product_name?.trim() || null,
  };
};

async function leadForPayment(
  db: Db,
  orgId: string,
  p: { client_id: string | null; raw: { email?: string | null } | null },
): Promise<string | null> {
  if (p.client_id) {
    const { data: c } = await db
      .from("clients")
      .select("lead_id, email")
      .eq("org_id", orgId)
      .eq("id", p.client_id)
      .maybeSingle();
    if (c?.lead_id) return c.lead_id as string;
    const byClient = await leadForEmail(db, orgId, c?.email);
    if (byClient) return byClient;
  }
  return leadForEmail(db, orgId, p.raw?.email);
}

type PaymentPick = {
  id: string;
  client_id: string | null;
  collected_at: string;
  raw: { email?: string | null } | null;
};

async function discoverFailedPayments(db: Db, auto: AutomationRow, now: Date): Promise<Subject[]> {
  const { data, error } = await db
    .from("payments")
    .select("id, client_id, collected_at, raw")
    .eq("org_id", auto.org_id)
    .eq("status", "failed")
    .gte("collected_at", since(auto, now))
    .lte("collected_at", now.toISOString())
    .order("collected_at")
    .limit(500);
  if (error) throw new Error(error.message);
  const payments = (data ?? []) as PaymentPick[];
  if (!payments.length) return [];
  const leads = new Map<string, string | null>();
  for (const p of payments) leads.set(p.id, await leadForPayment(db, auto.org_id, p));
  const leadIds = [...new Set([...leads.values()].filter((x): x is string => !!x))];
  if (!leadIds.length) return [];
  const { data: runRows } = await db
    .from("automation_runs")
    .select("lead_id, payment_id, status, trigger_at, finished_at")
    .eq("automation_id", auto.id)
    .in("lead_id", leadIds);
  const runs = (runRows ?? []) as Array<{
    lead_id: string;
    payment_id: string | null;
    status: string;
    trigger_at: string | null;
    finished_at: string | null;
  }>;
  // One sequence per failure episode: a card that fails on every retry gets
  // one sequence, not one per retry. A failure is covered when a sequence for
  // the same person was already running at the time it happened.
  const t = (iso: string | null) => (iso ? new Date(iso).getTime() : NaN);
  const covered = (leadId: string, at: number) =>
    runs.some(
      (r) =>
        r.lead_id === leadId &&
        t(r.trigger_at) <= at &&
        (r.status === "active" || t(r.finished_at) >= at),
    );
  const out: Subject[] = [];
  for (const p of payments) {
    const leadId = leads.get(p.id);
    if (!leadId || runs.some((r) => r.payment_id === p.id)) continue;
    if (covered(leadId, t(p.collected_at))) continue;
    runs.push({
      lead_id: leadId,
      payment_id: p.id,
      status: "active",
      trigger_at: p.collected_at,
      finished_at: null,
    });
    out.push({
      subject_key: `payment:${p.id}`,
      lead_id: leadId,
      payment_id: p.id,
      client_id: p.client_id,
      trigger_at: p.collected_at,
    });
  }
  return out;
}

async function failedPaymentState(db: Db, orgId: string, run: RunRow, ws: Ws): Promise<RunState> {
  const p = run.payments;
  if (!p) return { go: false, status: "stopped", reason: "The payment was removed" };
  if (p.status === "paid" || p.status === "refunded")
    return { go: false, status: "stopped", reason: "They paid" };
  const triggerAt = run.trigger_at ?? run.started_at;
  let later = db
    .from("payments")
    .select("id")
    .eq("org_id", orgId)
    .eq("status", "paid")
    .gt("collected_at", triggerAt)
    .limit(1);
  const email = normalizeEmail(p.raw?.email);
  if (p.client_id) later = later.eq("client_id", p.client_id);
  else if (email) later = later.ilike("raw->>email", email);
  else later = null;
  if (later) {
    const { data } = await later;
    if (data?.length) return { go: false, status: "stopped", reason: "They paid" };
  }
  return {
    go: true,
    triggerAt,
    callAt: null,
    email: run.leads?.email ?? run.clients?.email ?? p.raw?.email ?? null,
    vars: paymentVars(run, ws),
  };
}

async function discoverNewClients(db: Db, auto: AutomationRow, now: Date): Promise<Subject[]> {
  const { data, error } = await db
    .from("payments")
    .select("id, client_id, collected_at, raw")
    .eq("org_id", auto.org_id)
    .eq("status", "paid")
    .not("client_id", "is", null)
    .gte("collected_at", since(auto, now))
    .lte("collected_at", now.toISOString())
    .order("collected_at")
    .limit(500);
  if (error) throw new Error(error.message);
  const out: Subject[] = [];
  const seen = new Set<string>();
  for (const p of (data ?? []) as PaymentPick[]) {
    if (!p.client_id || seen.has(p.client_id)) continue;
    seen.add(p.client_id);
    // Only their first payment makes them new.
    const { data: first } = await db
      .from("payments")
      .select("id")
      .eq("org_id", auto.org_id)
      .eq("client_id", p.client_id)
      .eq("status", "paid")
      .order("collected_at")
      .limit(1);
    if (first?.[0]?.id !== p.id) continue;
    const leadId = await leadForPayment(db, auto.org_id, p);
    if (!leadId) continue;
    out.push({
      subject_key: `client:${p.client_id}`,
      lead_id: leadId,
      payment_id: p.id,
      client_id: p.client_id,
      trigger_at: p.collected_at,
    });
  }
  return out;
}

/* No-show ----------------------------------------------------------- */

type NoShowPick = {
  id: string;
  lead_id: string | null;
  lead_email: string | null;
  created_at: string;
};

/**
 * Calls a closer marked as no-shows since the recipe was turned on. The
 * post-call form records the outcome as its own call row, often with only
 * the lead's email, so the lead is found by id or by email. One sequence at
 * a time per person: a no-show logged twice (both forms), or a second one
 * while the first sequence is still going, doesn't start another.
 */
async function discoverNoShows(db: Db, auto: AutomationRow, now: Date): Promise<Subject[]> {
  const { data, error } = await db
    .from("calls")
    .select("id, lead_id, lead_email, created_at")
    .eq("org_id", auto.org_id)
    .eq("status", "no_show")
    .gte("created_at", since(auto, now))
    .lte("created_at", now.toISOString())
    .order("created_at")
    .limit(500);
  if (error) throw new Error(error.message);
  const calls = (data ?? []) as NoShowPick[];
  if (!calls.length) return [];
  const leads = new Map<string, string | null>();
  for (const c of calls)
    leads.set(c.id, c.lead_id ?? (await leadForEmail(db, auto.org_id, c.lead_email)));
  const leadIds = [...new Set([...leads.values()].filter((x): x is string => !!x))];
  if (!leadIds.length) return [];
  const { data: runRows } = await db
    .from("automation_runs")
    .select("lead_id, call_id, status, trigger_at, finished_at")
    .eq("automation_id", auto.id)
    .in("lead_id", leadIds);
  const runs = (runRows ?? []) as Array<{
    lead_id: string;
    call_id: string | null;
    status: string;
    trigger_at: string | null;
    finished_at: string | null;
  }>;
  const t = (iso: string | null) => (iso ? new Date(iso).getTime() : NaN);
  const covered = (leadId: string, at: number) =>
    runs.some(
      (r) =>
        r.lead_id === leadId &&
        t(r.trigger_at) <= at &&
        (r.status === "active" || t(r.finished_at) >= at),
    );
  const out: Subject[] = [];
  for (const c of calls) {
    const leadId = leads.get(c.id);
    if (!leadId || runs.some((r) => r.call_id === c.id)) continue;
    if (covered(leadId, t(c.created_at))) continue;
    runs.push({
      lead_id: leadId,
      call_id: c.id,
      status: "active",
      trigger_at: c.created_at,
      finished_at: null,
    });
    out.push({
      subject_key: `noshow:${c.id}`,
      lead_id: leadId,
      call_id: c.id,
      trigger_at: c.created_at,
    });
  }
  return out;
}

async function noShowState(db: Db, orgId: string, run: RunRow, ws: Ws): Promise<RunState> {
  const call = run.calls;
  if (!call) return { go: false, status: "stopped", reason: "The call was removed" };
  if (call.status !== "no_show")
    return { go: false, status: "stopped", reason: "No longer marked a no-show" };
  const triggerAt = run.trigger_at ?? call.created_at;
  if (
    call.scheduled_for &&
    new Date(triggerAt).getTime() - new Date(call.scheduled_for).getTime() >
      NO_SHOW_MAX_LOG_DELAY_MS
  )
    return {
      go: false,
      status: "stopped",
      reason: "Marked a no-show more than two days after the call.",
    };

  // Booked again: any call for them logged after the no-show that isn't
  // another no-show record or a cancelled booking.
  const email = normalizeEmail(run.leads?.email ?? call.lead_email);
  const later = (q: ReturnType<Db["from"]>) =>
    q
      .eq("org_id", orgId)
      .gt("created_at", triggerAt)
      .neq("status", "no_show")
      .eq("cancelled", false)
      .limit(1);
  const { data: byId } = await later(db.from("calls").select("id").eq("lead_id", run.lead_id));
  let rebooked = !!byId?.length;
  if (!rebooked && email) {
    const { data: byEmail } = await later(
      db
        .from("calls")
        .select("id")
        .ilike(
          "lead_email",
          email.replace(/[\\%_]/g, (c) => `\\${c}`),
        ),
    );
    rebooked = !!byEmail?.length;
  }
  if (rebooked) return { go: false, status: "stopped", reason: "They booked again" };

  const activity = await threadActivity(db, orgId, run.lead_id, triggerAt);
  if (activity.replied) return { go: false, status: "stopped", reason: "They replied" };
  const teamReached = activity.teamReached || (await hasDialed(db, orgId, run.lead_id, triggerAt));
  return {
    go: true,
    triggerAt,
    callAt: null,
    email: run.leads?.email ?? call.lead_email,
    vars: { ...baseVars(run, ws), closer_name: call.closer_name?.trim() || null },
    skipSms: teamReached ? "Someone on the team already reached out." : undefined,
  };
}

const RECIPE_RUNNERS: Record<
  Recipe,
  {
    discover: (db: Db, auto: AutomationRow, now: Date) => Promise<Subject[]>;
    state: (db: Db, orgId: string, run: RunRow, ws: Ws, now: Date) => Promise<RunState>;
  }
> = {
  call_reminders: {
    discover: discoverCalls,
    state: (db, _o, run, ws, now) => callState(db, run, ws, now),
  },
  applied_not_booked: {
    discover: discoverApplications,
    state: (db, o, run, ws) => applicationState(db, o, run, ws),
  },
  payment_failed: {
    discover: discoverFailedPayments,
    state: (db, o, run, ws) => failedPaymentState(db, o, run, ws),
  },
  no_show: {
    discover: discoverNoShows,
    state: (db, o, run, ws) => noShowState(db, o, run, ws),
  },
  welcome: {
    discover: discoverNewClients,
    state: async (_db, _o, run, ws) => ({
      go: true,
      triggerAt: run.trigger_at ?? run.started_at,
      callAt: null,
      email: run.leads?.email ?? run.clients?.email ?? run.payments?.raw?.email ?? null,
      vars: paymentVars(run, ws),
    }),
  },
};

/* The shared step loop ---------------------------------------------- */

async function finishRun(
  db: Db,
  runId: string,
  now: Date,
  status: "done" | "stopped",
  reason?: string,
) {
  await db
    .from("automation_runs")
    .update({ status, stop_reason: reason ?? null, finished_at: now.toISOString() })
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

const SUBJECT_NOUN: Record<Recipe, string> = {
  call_reminders: "call",
  applied_not_booked: "lead",
  payment_failed: "payment",
  welcome: "client",
  no_show: "no-show",
};

function missingReason(field: string, recipe: Recipe): string {
  if (field === "call_day" || field === "call_time")
    return "Set the business time zone in Settings: the message uses the call's time.";
  if (field === "booking_link")
    return "Add your booking link in Settings (Scheduling): the message uses {booking_link}.";
  const what = FIELDS[field as keyof typeof FIELDS] ?? field;
  return `Nothing to fill {${field}} (${what.toLowerCase()}) for this ${SUBJECT_NOUN[recipe]}.`;
}

async function runRecipe(
  db: Db,
  auto: AutomationRow,
  now: Date,
  providers: Providers,
): Promise<{ sent: number; skipped: number; failed: number }> {
  const counts = { sent: 0, skipped: 0, failed: 0 };
  const runner = RECIPE_RUNNERS[auto.recipe];
  const steps = effectiveSteps(auto.recipe, auto.steps);
  const enabledAt = new Date(auto.enabled_at ?? now).toISOString();

  const subjects = await runner.discover(db, auto, now);
  if (subjects.length)
    await db.from("automation_runs").upsert(
      subjects.map((s) => ({
        org_id: auto.org_id,
        automation_id: auto.id,
        lead_id: s.lead_id,
        subject_key: s.subject_key,
        trigger_at: s.trigger_at,
        call_id: s.call_id ?? null,
        payment_id: s.payment_id ?? null,
        client_id: s.client_id ?? null,
      })),
      { onConflict: "automation_id,subject_key", ignoreDuplicates: true },
    );

  const { data: runRows } = await db
    .from("automation_runs")
    .select(RUN_SELECT)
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
    automation: RECIPE_INFO[auto.recipe].name,
  };

  for (const run of runs) {
    const st = await runner.state(db, auto.org_id, run, ws, now);
    if (!st.go) {
      if (st.skipRest)
        for (const s of steps)
          if (!done.has(`${run.id}:${s.id}`))
            await record(
              db,
              { org_id: auto.org_id, run_id: run.id, step_id: s.id, channel: s.channel },
              "skipped",
              st.skipRest,
            );
      await finishRun(db, run.id, now, st.status, st.reason);
      continue;
    }

    let pending = 0;
    for (const step of steps) {
      if (done.has(`${run.id}:${step.id}`)) continue;
      const key = { org_id: auto.org_id, run_id: run.id, step_id: step.id, channel: step.channel };
      const d = stepDecision(step, {
        now,
        triggerAt: st.triggerAt,
        callAt: st.callAt,
        enabledAt,
        beforeOnReason: st.beforeOnReason,
      });
      if (d.do === "wait") {
        pending++;
        continue;
      }
      if (d.do === "skip") {
        if (await record(db, key, "skipped", d.reason)) counts.skipped++;
        continue;
      }
      if (step.channel === "sms" && st.skipSms) {
        if (await record(db, key, "skipped", st.skipSms)) counts.skipped++;
        continue;
      }
      const body = renderTemplate(step.body, st.vars);
      const subject = renderTemplate(step.subject ?? "", st.vars);
      const missing = [...new Set([...body.missing, ...subject.missing])];
      if (missing.length) {
        if (await record(db, key, "skipped", missingReason(missing[0], auto.recipe)))
          counts.skipped++;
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
              to: st.email ?? "",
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
    if (!pending) await finishRun(db, run.id, now, "done");
  }
  return counts;
}

/** One scheduler pass over every workspace's enabled automations. */
export async function processAutomations(
  db: Db,
  now: Date = new Date(),
  providers: Providers = {},
  /** Only this workspace (tests, which share one database, run side by side). */
  scope: { orgId?: string } = {},
): Promise<{ sent: number; skipped: number; failed: number; errors: string[] }> {
  const total = { sent: 0, skipped: 0, failed: 0, errors: [] as string[] };
  let q = db
    .from("automations")
    .select("id, org_id, recipe, enabled, steps, enabled_at")
    .eq("enabled", true);
  if (scope.orgId) q = q.eq("org_id", scope.orgId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  for (const auto of (data ?? []) as AutomationRow[]) {
    if (!(RECIPES as readonly string[]).includes(auto.recipe)) continue;
    try {
      const c = await runRecipe(db, auto, now, providers);
      total.sent += c.sent;
      total.skipped += c.skipped;
      total.failed += c.failed;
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
  const ws = await workspaceContext(db, orgId);
  return {
    automations: out,
    canEdit,
    channels: { sms: !!line?.length, email: !!domain?.length },
    setup: { bookingLink: !!ws.bookingLink, timeZone: !!ws.timeZone },
  };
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
        : { kind: s.when.kind, minutes: s.when.minutes },
    ...(s.channel === "email" ? { subject: (s.subject ?? "").trim() } : {}),
    body: s.body.trim(),
  })) as Step[];
  if (!steps.length) throw new Error("Keep at least one step, or turn the automation off.");
  const problems = stepProblems(steps, input.recipe);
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
