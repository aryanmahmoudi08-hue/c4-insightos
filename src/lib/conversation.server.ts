/**
 * The Inbox's reads: the list of conversations, and one lead's whole thread.
 * Both go through the claim rules (lead-claims.ts), so a rep only reads the
 * threads of leads that are theirs, new leads in the pool, and leads they're
 * on a call for. Managers read everything in the workspace.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildLeadJourney } from "./lead-journey";
import { toE164 } from "./comms/phone";
import { SUPPRESSED_TEXT, normalizeEmail, stripQuotedReply } from "./comms/email-rules";
import { loadJourney } from "./lead-journey-load";
import type { ConvMessage } from "./conversation";
import {
  MANAGER_ROLES,
  POOL_DAYS,
  canClaim,
  claimState,
  ownerOf,
  type ClaimState,
} from "./lead-claims";
import { CLAIM_COLUMNS, accessFor, displayNames, memberRolesIn } from "./lead-claims.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* tables and claim columns are ahead of the generated types
type Db = SupabaseClient<any, any, any>;

export type ClaimView = ClaimState & { ownerName: string | null };

const isManager = (roles: string[]) =>
  roles.some((r) => (MANAGER_ROLES as readonly string[]).includes(r));

/* ------------------------------------------------------------------ list */

export type InboxRow = {
  leadId: string;
  name: string;
  status: string | null;
  createdAt: string;
  lastAt: string;
  preview: string | null;
  unread: number;
  claim: ClaimView;
  booked: boolean;
};

export type InboxView = "new" | "mine" | "all";

type LeadRow = {
  id: string;
  full_name: string | null;
  status: string | null;
  created_at: string;
  claimed_by: string | null;
  claimed_at: string | null;
  claim_worked_at: string | null;
  dm_owned_via: string | null;
  dm_setter_name: string | null;
  assigned_setter_id: string | null;
};

const LIST_COLUMNS =
  "id, full_name, status, created_at, claimed_by, claimed_at, claim_worked_at, dm_owned_via, dm_setter_name, assigned_setter_id";

export async function inboxList(
  db: Db,
  input: { orgId: string; userId: string; view: InboxView },
  now: Date = new Date(),
): Promise<{ rows: InboxRow[]; canClaim: boolean; isManager: boolean }> {
  const { orgId, userId } = input;
  const roles = await memberRolesIn(db, orgId, userId);
  if (!roles) throw new Error("You are not a member of this workspace.");
  const manager = isManager(roles);
  const view: InboxView = input.view === "all" && !manager ? "mine" : input.view;

  let leads: LeadRow[] = [];
  if (view === "new") {
    const since = new Date(now.getTime() - POOL_DAYS * 864e5).toISOString();
    const { data, error } = await db
      .from("leads")
      .select(LIST_COLUMNS)
      .eq("org_id", orgId)
      .is("dm_owned_via", null)
      .is("assigned_setter_id", null)
      .gte("created_at", since)
      // Unclaimed, or claimed and still waiting (shown as held / run out).
      .or(`claimed_by.is.null,claim_worked_at.is.null`)
      .order("created_at", { ascending: false })
      .limit(150);
    if (error) throw new Error(error.message);
    leads = (data ?? []) as LeadRow[];
  } else if (view === "mine") {
    const [{ data: owned }, { data: calls }] = await Promise.all([
      db
        .from("leads")
        .select(LIST_COLUMNS)
        .eq("org_id", orgId)
        .or(`claimed_by.eq.${userId},assigned_setter_id.eq.${userId}`)
        .order("created_at", { ascending: false })
        .limit(300),
      db
        .from("calls")
        .select("lead_id")
        .eq("org_id", orgId)
        .or(`closer_id.eq.${userId},setter_id.eq.${userId}`)
        .not("lead_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(300),
    ]);
    const extra = [
      ...new Set(((calls ?? []) as Array<{ lead_id: string }>).map((c) => c.lead_id)),
    ].filter((id) => !((owned ?? []) as LeadRow[]).some((l) => l.id === id));
    const { data: more } = extra.length
      ? await db
          .from("leads")
          .select(LIST_COLUMNS)
          .eq("org_id", orgId)
          .in("id", extra.slice(0, 200))
      : { data: [] };
    leads = [...((owned ?? []) as LeadRow[]), ...((more ?? []) as LeadRow[])];
  } else {
    // Everything with a conversation, newest message first.
    const { data: threads } = await db
      .from("crm_communication_threads")
      .select("legacy_lead_id, last_message_at")
      .eq("org_id", orgId)
      .not("legacy_lead_id", "is", null)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(300);
    const ids = [
      ...new Set(
        ((threads ?? []) as Array<{ legacy_lead_id: string }>).map((t) => t.legacy_lead_id),
      ),
    ].slice(0, 200);
    const { data } = ids.length
      ? await db.from("leads").select(LIST_COLUMNS).eq("org_id", orgId).in("id", ids)
      : { data: [] };
    leads = (data ?? []) as LeadRow[];
  }

  const ids = leads.map((l) => l.id);
  const [threadsRes, callsRes] = await Promise.all([
    ids.length
      ? db
          .from("crm_communication_threads")
          .select("id, legacy_lead_id, last_message_at, unread_count")
          .eq("org_id", orgId)
          .in("legacy_lead_id", ids)
      : Promise.resolve({ data: [] }),
    ids.length
      ? db.from("calls").select("lead_id").eq("org_id", orgId).in("lead_id", ids)
      : Promise.resolve({ data: [] }),
  ]);
  const threads = (threadsRes.data ?? []) as Array<{
    id: string;
    legacy_lead_id: string;
    last_message_at: string | null;
    unread_count: number;
  }>;
  const booked = new Set(
    ((callsRes.data ?? []) as Array<{ lead_id: string }>).map((c) => c.lead_id),
  );

  // The latest message per lead, for the preview line.
  const threadIds = threads.map((t) => t.id);
  const { data: latest } = threadIds.length
    ? await db
        .from("crm_communication_messages")
        .select("thread_id, direction, subject, body_text, created_at")
        .in("thread_id", threadIds)
        .order("created_at", { ascending: false })
        .limit(Math.min(1000, threadIds.length * 3))
    : { data: [] };
  const previewByThread = new Map<
    string,
    { direction: string; subject: string | null; body_text: string | null }
  >();
  for (const m of (latest ?? []) as Array<{
    thread_id: string;
    direction: string;
    subject: string | null;
    body_text: string | null;
  }>)
    if (!previewByThread.has(m.thread_id)) previewByThread.set(m.thread_id, m);

  const owners = leads.map((l) => ownerOf(claimState(l, now)));
  const names = await displayNames(db, owners);

  const rows: InboxRow[] = leads.map((l) => {
    const mine = threads.filter((t) => t.legacy_lead_id === l.id);
    const lastThread = [...mine].sort((a, b) =>
      (b.last_message_at ?? "").localeCompare(a.last_message_at ?? ""),
    )[0];
    const p = lastThread ? previewByThread.get(lastThread.id) : undefined;
    const claim = claimState(l, now);
    const owner = ownerOf(claim);
    return {
      leadId: l.id,
      name: l.full_name || "Unnamed lead",
      status: l.status,
      createdAt: l.created_at,
      lastAt: lastThread?.last_message_at ?? l.claim_worked_at ?? l.claimed_at ?? l.created_at,
      preview: p
        ? `${p.direction === "outbound" ? "You: " : ""}${p.subject ? `${p.subject} · ` : ""}${p.body_text ?? ""}`
        : null,
      unread: mine.reduce((n, t) => n + (t.unread_count ?? 0), 0),
      claim: {
        ...claim,
        ownerName: (owner && names.get(owner)) ?? (l.dm_owned_via ? l.dm_setter_name : null),
      },
      booked: booked.has(l.id),
    };
  });
  rows.sort((a, b) =>
    (view === "new" ? b.createdAt : b.lastAt).localeCompare(
      view === "new" ? a.createdAt : a.lastAt,
    ),
  );
  return { rows, canClaim: canClaim(roles), isManager: manager };
}

/* ---------------------------------------------------------------- thread */

export type ConversationResult = {
  lead: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    status: string | null;
    stage: string | null;
  };
  claim: ClaimView;
  access: {
    canView: boolean;
    canMessage: boolean;
    claimsOnContact: boolean;
    reason: string | null;
  };
  /** Present when they may read it. */
  thread: {
    steps: ReturnType<typeof buildLeadJourney>["steps"];
    summary: ReturnType<typeof buildLeadJourney>["summary"];
    messages: ConvMessage[];
    hasReplied: boolean;
    optedOut: boolean;
    /** Why email to them is blocked, or null. */
    emailBlocked: string | null;
    /** The subject of the latest email, for a reply. */
    lastSubject: string | null;
  } | null;
};

const automationName = (m: Record<string, unknown> | null) =>
  m?.source === "automation"
    ? typeof m.automation === "string"
      ? m.automation
      : "Automation"
    : null;

export async function loadConversation(
  db: Db,
  input: { orgId: string; leadId: string; userId: string },
  now: Date = new Date(),
): Promise<ConversationResult> {
  const { orgId, leadId } = input;
  const {
    lead: claimLead,
    access,
    ownerName,
  } = await accessFor(db, orgId, leadId, input.userId, now);
  const { data: full } = await db
    .from("leads")
    .select(
      `${CLAIM_COLUMNS}, status, pipeline_stage, created_at, first_touch_at, source_platform, source_campaign, application_partial, application_data`,
    )
    .eq("org_id", orgId)
    .eq("id", leadId)
    .single();
  const lead = full as typeof claimLead & {
    status: string | null;
    pipeline_stage: string | null;
    created_at: string;
    first_touch_at: string | null;
    source_platform: string | null;
    source_campaign: string | null;
    application_partial: boolean | null;
    application_data: Record<string, unknown> | null;
  };
  const claim = { ...claimState(lead, now), ownerName };
  const base = {
    lead: {
      id: lead.id,
      name: lead.full_name || "Unnamed lead",
      phone: access.canView ? lead.phone : null,
      email: access.canView ? lead.email : null,
      status: lead.status,
      stage: lead.pipeline_stage,
    },
    claim,
    access,
  };
  if (!access.canView) return { ...base, thread: null };

  const [journeyInput, threadsRes, callsRes, notesRes] = await Promise.all([
    loadJourney(db, orgId, lead),
    db
      .from("crm_communication_threads")
      .select("id, channel, metadata")
      .eq("org_id", orgId)
      .eq("legacy_lead_id", leadId),
    db
      .from("crm_call_sessions")
      .select(
        "id, direction, status, disposition, notes, duration_seconds, created_at, created_by, crm_call_recordings(id, status)",
      )
      .eq("org_id", orgId)
      .eq("legacy_lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(200),
    db
      .from("lead_notes")
      .select("id, body, created_at, author_id")
      .eq("org_id", orgId)
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  const threads = (threadsRes.data ?? []) as Array<{ id: string; channel: string }>;
  const { data: msgRows } = threads.length
    ? await db
        .from("crm_communication_messages")
        .select(
          "id, thread_id, direction, status, subject, body_text, error_message, created_at, created_by, metadata",
        )
        .in(
          "thread_id",
          threads.map((t) => t.id),
        )
        .neq("direction", "internal")
        .order("created_at", { ascending: false })
        .limit(500)
    : { data: [] };
  type MsgRow = {
    id: string;
    thread_id: string;
    direction: "inbound" | "outbound";
    status: string;
    subject: string | null;
    body_text: string | null;
    error_message: string | null;
    created_at: string;
    created_by: string | null;
    metadata: Record<string, unknown> | null;
  };
  const emailThreads = new Set(threads.filter((t) => t.channel === "email").map((t) => t.id));
  const allMsgs = (msgRows ?? []) as MsgRow[];
  const texts = allMsgs.filter((m) => !emailThreads.has(m.thread_id));
  const emails = allMsgs.filter((m) => emailThreads.has(m.thread_id));
  const calls = (callsRes.data ?? []) as Array<{
    id: string;
    direction: "inbound" | "outbound";
    status: string;
    disposition: string | null;
    notes: string | null;
    duration_seconds: number | null;
    created_at: string;
    created_by: string | null;
    crm_call_recordings: Array<{ id: string; status: string }> | null;
  }>;
  const notes = (notesRes.data ?? []) as Array<{
    id: string;
    body: string;
    created_at: string;
    author_id: string | null;
  }>;

  const blastIds = [
    ...new Set(
      texts.map((t) => t.metadata?.blast_id).filter((x): x is string => typeof x === "string"),
    ),
  ];
  const [people, blastsRes] = await Promise.all([
    displayNames(db, [
      ...allMsgs.map((t) => t.created_by),
      ...calls.map((c) => c.created_by),
      ...notes.map((n) => n.author_id),
    ]),
    blastIds.length
      ? db.from("sms_blasts").select("id, name").in("id", blastIds)
      : Promise.resolve({ data: [] }),
  ]);
  const blastName = new Map(
    ((blastsRes.data ?? []) as Array<{ id: string; name: string | null }>).map((b) => [
      b.id,
      b.name,
    ]),
  );
  const nameOf = (id: string | null) => (id ? (people.get(id) ?? "A teammate") : null);

  const messages: ConvMessage[] = [
    ...texts.map((t): ConvMessage => ({
      kind: "text",
      id: t.id,
      at: t.created_at,
      direction: t.direction,
      body: t.body_text,
      status: t.status,
      service: typeof t.metadata?.service === "string" ? (t.metadata.service as string) : null,
      author: t.direction === "outbound" ? nameOf(t.created_by) : null,
      blast:
        typeof t.metadata?.blast_id === "string"
          ? (blastName.get(t.metadata.blast_id as string) ?? "SMS blast")
          : null,
      automation: automationName(t.metadata),
    })),
    ...emails.map((e): ConvMessage => ({
      kind: "email",
      id: e.id,
      at: e.created_at,
      direction: e.direction,
      subject: e.subject,
      body: e.direction === "inbound" ? stripQuotedReply(e.body_text) : e.body_text,
      status: e.status,
      error: e.error_message,
      author: e.direction === "outbound" ? nameOf(e.created_by) : null,
      automation: automationName(e.metadata),
    })),
    ...calls.map((c): ConvMessage => ({
      kind: "call",
      id: c.id,
      at: c.created_at,
      direction: c.direction,
      status: c.status,
      durationSeconds: c.duration_seconds,
      disposition: c.disposition,
      notes: c.notes,
      author: nameOf(c.created_by),
      recordingIds: (c.crm_call_recordings ?? [])
        .filter((r) => r.status === "available")
        .map((r) => r.id),
    })),
    ...notes.map((n): ConvMessage => ({
      kind: "note",
      id: n.id,
      at: n.created_at,
      body: n.body,
      author: nameOf(n.author_id),
    })),
  ];

  // Opened by the person it belongs to (or a manager): nothing is unread now.
  const ownerOrManager =
    ownerOf(claim) === input.userId ||
    isManager((await memberRolesIn(db, orgId, input.userId)) ?? []);
  if (ownerOrManager && threads.length)
    await db
      .from("crm_communication_threads")
      .update({ unread_count: 0 })
      .in(
        "id",
        threads.map((t) => t.id),
      )
      .gt("unread_count", 0);

  let optedOut = false;
  {
    const e164 = toE164(lead.phone);
    if (e164) {
      const { data: oo } = await db
        .from("sms_opt_outs")
        .select("id")
        .eq("org_id", orgId)
        .eq("phone", e164)
        .maybeSingle();
      optedOut = !!oo;
    }
  }

  // Whether email to them is blocked (unsubscribed, bounced, spam report).
  let emailBlocked: string | null = null;
  {
    const addr = normalizeEmail(lead.email);
    if (addr) {
      const { data: sup } = await db
        .from("email_suppressions")
        .select("reason")
        .eq("org_id", orgId)
        .eq("email", addr)
        .maybeSingle();
      emailBlocked = sup ? (SUPPRESSED_TEXT[sup.reason as string] ?? SUPPRESSED_TEXT.manual) : null;
    }
  }
  const lastEmail = [...emails].find((e) => e.subject);

  const { steps, summary } = buildLeadJourney(journeyInput);
  return {
    ...base,
    thread: {
      steps,
      summary,
      messages,
      hasReplied: texts.some((t) => t.direction === "inbound"),
      optedOut,
      emailBlocked,
      lastSubject: lastEmail?.subject ?? null,
    },
  };
}

/** A note on the lead only the team sees. The same notes as the lead's Notes tab. */
export async function addLeadNote(
  db: Db,
  input: { orgId: string; leadId: string; userId: string; body: string },
) {
  const body = input.body.trim();
  if (!body) throw new Error("Write the note first.");
  const { access } = await accessFor(db, input.orgId, input.leadId, input.userId);
  if (!access.canView) throw new Error(access.reason ?? "You can't add notes to this lead.");
  const { error } = await db
    .from("lead_notes")
    .insert({ org_id: input.orgId, lead_id: input.leadId, body, author_id: input.userId });
  if (error) throw new Error(error.message);
}

/** The workspace's setters and dialers, for a manager handing a lead over. */
export async function listClaimers(db: Db, orgId: string) {
  const { data } = await db
    .from("memberships")
    .select("user_id, role, additional_roles")
    .eq("org_id", orgId);
  const reps = (
    (data ?? []) as Array<{
      user_id: string;
      role: string;
      additional_roles: string[] | null;
    }>
  ).filter((m) => canClaim([m.role, ...(m.additional_roles ?? [])]));
  const names = await displayNames(
    db,
    reps.map((r) => r.user_id),
  );
  return reps
    .map((r) => ({ userId: r.user_id, name: names.get(r.user_id) ?? "Unnamed rep" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
