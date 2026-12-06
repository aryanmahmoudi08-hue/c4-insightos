/**
 * Claims applied to real rows. The rules are in lead-claims.ts.
 *
 * Every function takes the Supabase client to use, so the integration tests
 * run them against a throwaway database; callers pass supabaseAdmin.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { allRoles } from "./permissions";
import {
  CLAIM_WINDOW_MS,
  canClaim,
  claimState,
  isClaimable,
  leadAccess,
  ownerOf,
  type ClaimLead,
  type LeadAccess,
} from "./lead-claims";

// leads.claimed_* and lead_claims are ahead of the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = SupabaseClient<any, any, any>;

export const CLAIM_COLUMNS =
  "id, full_name, phone, email, claimed_by, claimed_at, claim_worked_at, dm_owned_via, dm_setter_name, assigned_setter_id";

export type ClaimLeadRow = ClaimLead & {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
};

export async function memberRolesIn(db: Db, orgId: string, userId: string) {
  const { data } = await db
    .from("memberships")
    .select("role, additional_roles")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  return data ? allRoles(data.role, data.additional_roles) : null;
}

export async function loadClaimLead(db: Db, orgId: string, leadId: string) {
  const { data, error } = await db
    .from("leads")
    .select(CLAIM_COLUMNS)
    .eq("org_id", orgId)
    .eq("id", leadId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ClaimLeadRow | null) ?? null;
}

export async function displayNames(db: Db, ids: (string | null | undefined)[]) {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  const out = new Map<string, string>();
  if (!uniq.length) return out;
  const { data } = await db.from("profiles").select("id, display_name").in("id", uniq);
  for (const p of (data ?? []) as Array<{ id: string; display_name: string | null }>)
    if (p.display_name) out.set(p.id, p.display_name);
  return out;
}

/** Whether this person is the closer or setter on one of the lead's calls. */
async function onACall(db: Db, orgId: string, leadId: string, userId: string) {
  const { data } = await db
    .from("calls")
    .select("id")
    .eq("org_id", orgId)
    .eq("lead_id", leadId)
    .or(`closer_id.eq.${userId},setter_id.eq.${userId}`)
    .limit(1);
  return !!data?.length;
}

export type AccessResult = {
  lead: ClaimLeadRow;
  roles: string[];
  access: LeadAccess;
  ownerName: string | null;
};

/** The lead plus what this person may do with it. Throws if they aren't a member. */
export async function accessFor(
  db: Db,
  orgId: string,
  leadId: string,
  userId: string,
  now: Date = new Date(),
): Promise<AccessResult> {
  const roles = await memberRolesIn(db, orgId, userId);
  if (!roles) throw new Error("You are not a member of this workspace.");
  const lead = await loadClaimLead(db, orgId, leadId);
  if (!lead) throw new Error("Lead not found.");
  const owner = ownerOf(claimState(lead, now));
  const names = await displayNames(db, [owner]);
  const ownerName =
    (owner && names.get(owner)) ?? (lead.dm_owned_via ? (lead.dm_setter_name ?? null) : null);
  const access = leadAccess(
    lead,
    { userId, roles, onACall: await onACall(db, orgId, leadId, userId) },
    ownerName,
    now,
  );
  return { lead, roles, access, ownerName };
}

/** An unworked claim this person holds on some other lead, if any. */
async function otherOpenClaim(db: Db, orgId: string, userId: string, leadId: string, now: Date) {
  const cutoff = new Date(now.getTime() - CLAIM_WINDOW_MS).toISOString();
  const { data } = await db
    .from("leads")
    .select("id, full_name")
    .eq("org_id", orgId)
    .eq("claimed_by", userId)
    .is("claim_worked_at", null)
    .gt("claimed_at", cutoff)
    .neq("id", leadId)
    .limit(1);
  return ((data ?? []) as Array<{ id: string; full_name: string | null }>)[0] ?? null;
}

/**
 * Claim a lead from the pool. Only one person can win: the update only
 * applies while the lead is still unclaimed or its claim has run out.
 */
export async function claimLead(
  db: Db,
  input: { orgId: string; leadId: string; userId: string },
  now: Date = new Date(),
): Promise<{ claimedAt: string; expiresAt: string }> {
  const { orgId, leadId, userId } = input;
  const roles = await memberRolesIn(db, orgId, userId);
  if (!roles) throw new Error("You are not a member of this workspace.");
  if (!canClaim(roles)) throw new Error("New leads are claimed by setters and dialers.");
  const lead = await loadClaimLead(db, orgId, leadId);
  if (!lead) throw new Error("Lead not found.");
  const s = claimState(lead, now);
  if (s.state === "dm") throw new Error("DM leads belong to their setter and can't be claimed.");
  if (ownerOf(s) === userId && s.state !== "expired")
    return {
      claimedAt: lead.claimed_at ?? now.toISOString(),
      expiresAt: s.state === "holding" ? s.expiresAt : now.toISOString(),
    };
  if (!isClaimable(lead, now) && ownerOf(s) !== userId) {
    const names = await displayNames(db, [ownerOf(s)]);
    throw new Error(`${names.get(ownerOf(s) ?? "") ?? "Another rep"} already has this lead.`);
  }
  const other = await otherOpenClaim(db, orgId, userId, leadId, now);
  if (other)
    throw new Error(
      `Reach out to ${other.full_name ?? "the lead you claimed"} first. You can hold one new lead at a time.`,
    );

  const at = now.toISOString();
  const cutoff = new Date(now.getTime() - CLAIM_WINDOW_MS).toISOString();
  const { data: won, error } = await db
    .from("leads")
    .update({ claimed_by: userId, claimed_at: at, claim_worked_at: null })
    .eq("org_id", orgId)
    .eq("id", leadId)
    .is("dm_owned_via", null)
    .is("assigned_setter_id", null)
    .or(`claimed_by.is.null,and(claim_worked_at.is.null,claimed_at.lt.${cutoff})`)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!won) throw new Error("Someone else just claimed this lead.");

  // The claim this one replaced ran out without anyone reaching out.
  await db
    .from("lead_claims")
    .update({ ended_at: at, outcome: "expired" })
    .eq("lead_id", leadId)
    .is("ended_at", null);
  const { error: logErr } = await db
    .from("lead_claims")
    .insert({ org_id: orgId, lead_id: leadId, user_id: userId, claimed_at: at });
  if (logErr) throw new Error(logErr.message);
  return { claimedAt: at, expiresAt: new Date(now.getTime() + CLAIM_WINDOW_MS).toISOString() };
}

/**
 * The holder reached out (a dial or a text went out). The lead is now theirs.
 * Does nothing when they don't hold an unworked claim on it.
 */
export async function markLeadWorked(
  db: Db,
  input: { orgId: string; leadId: string; userId: string; via: "call" | "text" | "email" },
  now: Date = new Date(),
): Promise<boolean> {
  const at = now.toISOString();
  const { data } = await db
    .from("leads")
    .update({ claim_worked_at: at })
    .eq("org_id", input.orgId)
    .eq("id", input.leadId)
    .eq("claimed_by", input.userId)
    .is("claim_worked_at", null)
    .select("id")
    .maybeSingle();
  if (!data) return false;
  await db
    .from("lead_claims")
    .update({ worked_at: at, worked_via: input.via, ended_at: at, outcome: "worked" })
    .eq("lead_id", input.leadId)
    .eq("user_id", input.userId)
    .is("ended_at", null);
  return true;
}

/** Give back a lead you claimed but haven't reached out to. */
export async function releaseClaim(
  db: Db,
  input: { orgId: string; leadId: string; userId: string },
  now: Date = new Date(),
) {
  const at = now.toISOString();
  const { data } = await db
    .from("leads")
    .update({ claimed_by: null, claimed_at: null, claim_worked_at: null })
    .eq("org_id", input.orgId)
    .eq("id", input.leadId)
    .eq("claimed_by", input.userId)
    .is("claim_worked_at", null)
    .select("id")
    .maybeSingle();
  if (!data) throw new Error("You can only give back a lead you claimed and haven't contacted.");
  await db
    .from("lead_claims")
    .update({ ended_at: at, outcome: "released" })
    .eq("lead_id", input.leadId)
    .is("ended_at", null);
}

/** A manager hands a (non-DM) lead to a rep. It counts as theirs straight away. */
export async function reassignLead(
  db: Db,
  input: { orgId: string; leadId: string; toUserId: string; byUserId: string },
  now: Date = new Date(),
) {
  const roles = await memberRolesIn(db, input.orgId, input.byUserId);
  if (!roles?.some((r) => ["owner", "admin", "sales_manager", "growth_ops"].includes(r)))
    throw new Error("Only managers can hand a lead to someone else.");
  const toRoles = await memberRolesIn(db, input.orgId, input.toUserId);
  if (!toRoles) throw new Error("That person isn't in this workspace.");
  const lead = await loadClaimLead(db, input.orgId, input.leadId);
  if (!lead) throw new Error("Lead not found.");
  if (lead.dm_owned_via) throw new Error("DM leads stay with their setter.");
  const at = now.toISOString();
  const { error } = await db
    .from("leads")
    .update({ claimed_by: input.toUserId, claimed_at: at, claim_worked_at: at })
    .eq("org_id", input.orgId)
    .eq("id", input.leadId);
  if (error) throw new Error(error.message);
  await db
    .from("lead_claims")
    .update({ ended_at: at, outcome: "reassigned" })
    .eq("lead_id", input.leadId)
    .is("ended_at", null);
  await db.from("lead_claims").insert({
    org_id: input.orgId,
    lead_id: input.leadId,
    user_id: input.toUserId,
    claimed_at: at,
    worked_at: at,
    ended_at: at,
    outcome: "reassigned",
    assigned_by: input.byUserId,
  });
}

/**
 * Before a rep texts or dials: check they may, and claim the lead if it's a
 * pool lead (whoever reaches out first gets it). Throws with the reason when
 * they may not.
 */
export async function prepareContact(
  db: Db,
  input: { orgId: string; leadId: string; userId: string },
  now: Date = new Date(),
): Promise<AccessResult> {
  const r = await accessFor(db, input.orgId, input.leadId, input.userId, now);
  if (!r.access.canMessage) throw new Error(r.access.reason ?? "You can't message this lead.");
  if (r.access.claimsOnContact) await claimLead(db, input, now);
  return r;
}
