/**
 * What the Live activity panel needs beyond the feed itself: who is on which
 * item ("I'm on it"), who holds each lead, and what the viewer may do.
 *
 * Reads and writes go through the caller's own RLS-scoped client, in their
 * active workspace. Only display names are read with the service-role client
 * (profiles aren't readable across members), and only for people RLS already
 * returned.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { activeOrgId } from "./active-workspace.server";
import { claimState, CLAIM_ROLES, MANAGER_ROLES, type ClaimLead } from "./lead-claims";
import { displayNames, memberRolesIn } from "./lead-claims.server";
import type { ActivityContext, ActivityHandle, LeadHolder } from "./live-activity";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- activity_handles is ahead of the generated types
type Db = SupabaseClient<any>;

export async function getActivityContext(
  supabase: Db,
  userId: string,
  input: { itemKeys: string[]; leadIds: string[] },
  deps: { names?: Db } = {},
): Promise<ActivityContext | null> {
  const orgId = await activeOrgId(supabase, userId);
  if (!orgId) return null;
  const itemKeys = [...new Set(input.itemKeys)].slice(0, 200);
  const leadIds = [...new Set(input.leadIds)].slice(0, 200);

  const [roles, handlesRes, leadsRes] = await Promise.all([
    memberRolesIn(supabase as never, orgId, userId),
    itemKeys.length
      ? supabase
          .from("activity_handles")
          .select("item_key, user_id, created_at")
          .eq("org_id", orgId)
          .in("item_key", itemKeys)
      : Promise.resolve({ data: [], error: null }),
    leadIds.length
      ? supabase
          .from("leads")
          .select(
            "id, claimed_by, claimed_at, claim_worked_at, dm_owned_via, dm_setter_name, assigned_setter_id",
          )
          .eq("org_id", orgId)
          .in("id", leadIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (handlesRes.error) throw new Error(handlesRes.error.message);
  if (leadsRes.error) throw new Error(leadsRes.error.message);

  const handleRows = (handlesRes.data ?? []) as {
    item_key: string;
    user_id: string;
    created_at: string;
  }[];
  const leadRows = (leadsRes.data ?? []) as (ClaimLead & { id: string })[];
  const states = leadRows.map((l) => ({ id: l.id, s: claimState(l) }));

  const people = [
    ...handleRows.map((h) => h.user_id),
    ...states.map(({ s }) => (s.state === "open" ? null : s.userId)),
  ];
  const nameDb =
    deps.names ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
  const names = await displayNames(nameDb as never, people);

  const leads: Record<string, LeadHolder> = {};
  for (const { id, s } of states) {
    const holder = s.state === "open" ? null : s.userId;
    leads[id] = {
      state: s.state,
      userId: holder,
      name:
        (holder && names.get(holder)) ||
        (s.state === "dm" ? s.name : null) ||
        (holder ? "A teammate" : null),
      expiresAt: s.state === "holding" ? s.expiresAt : null,
    };
  }

  const has = (list: readonly string[]) => !!roles?.some((r) => list.includes(r));
  return {
    orgId,
    me: userId,
    canClaim: has(CLAIM_ROLES),
    canAssign: has(MANAGER_ROLES),
    handles: handleRows.map((h) => ({
      itemKey: h.item_key,
      userId: h.user_id,
      name: names.get(h.user_id) ?? "A teammate",
      at: h.created_at,
    })),
    leads,
  };
}

/**
 * Say you're on an item, or let it go. Taking one someone else already
 * holds doesn't steal it: you get back who has it.
 */
export async function setActivityHandle(
  supabase: Db,
  userId: string,
  input: { itemKey: string; on: boolean },
): Promise<{ ok: true } | { ok: false; heldBy: string }> {
  const orgId = await activeOrgId(supabase, userId);
  if (!orgId) throw new Error("You're not in a workspace.");
  if (!input.on) {
    // RLS lets you remove your own; managers may clear anyone's.
    const { error } = await supabase
      .from("activity_handles")
      .delete()
      .eq("org_id", orgId)
      .eq("item_key", input.itemKey);
    if (error) throw new Error(error.message);
    return { ok: true };
  }
  const { error } = await supabase
    .from("activity_handles")
    .insert({ org_id: orgId, item_key: input.itemKey, user_id: userId });
  if (!error) return { ok: true };
  if (error.code !== "23505") throw new Error(error.message);
  const { data } = await supabase
    .from("activity_handles")
    .select("user_id")
    .eq("org_id", orgId)
    .eq("item_key", input.itemKey)
    .maybeSingle();
  const holder = (data as { user_id?: string } | null)?.user_id;
  if (holder === userId) return { ok: true };
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const names = await displayNames(supabaseAdmin as never, [holder]);
  return { ok: false, heldBy: (holder && names.get(holder)) || "A teammate" };
}
