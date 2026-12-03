import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pickWorkspace } from "./active-workspace";
import { requestedWorkspaceId } from "./active-workspace.server";

type WorkspaceMembership = {
  org_id: string;
  role: string;
  /** Extra rep roles held on top of `role` (20261120090000_multi_role_members.sql). */
  additional_roles: string[];
  organizations: { id: string; name: string; slug: string } | null;
};

/**
 * Resolves the caller's workspace membership. Deliberately does NOT create
 * an organization or membership when none exists — auto-provisioning here
 * was the app-code half of the self-service access hole closed alongside
 * the `handle_new_user()` trigger fix (see
 * 20260910090000_close_self_service_workspace_provisioning.sql). A signed-up
 * user with no approved membership gets `null` back; `_authenticated.tsx`
 * renders "Access Required" for that state instead of the app shell. The
 * sanctioned ways to acquire a membership are the request-access ->
 * admin-approval flow (submit_membership_request / approve_membership_request)
 * and, for the owner of a new client workspace, an invite an Ascend
 * operator created for their exact, verified email (client-workspaces.server).
 */
export async function ensureWorkspaceForUser(
  userId: string,
  /** The workspace the browser asked for (active-workspace.ts). Used only
   *  when the user is a member of it; otherwise their oldest workspace. */
  requested: string | null = requestedWorkspaceId(),
): Promise<WorkspaceMembership | null> {
  const found = await membershipFor(userId, requested);
  if (found) return found;
  const { claimWorkspaceInvite } = await import("./client-workspaces.server");
  return (await claimWorkspaceInvite(userId)) ? membershipFor(userId, requested) : null;
}

const MEMBERSHIP_COLS = "org_id, role, additional_roles, created_at, organizations(id, name, slug)";

async function membershipsOf(userId: string) {
  // additional_roles is ahead of the generated types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabaseAdmin as any)
    .from("memberships")
    .select(MEMBERSHIP_COLS)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<WorkspaceMembership & { created_at: string | null }>).map((m) => ({
    ...m,
    additional_roles: m.additional_roles ?? [],
  }));
}

async function membershipFor(
  userId: string,
  requested: string | null,
): Promise<WorkspaceMembership | null> {
  const m = pickWorkspace(await membershipsOf(userId), requested);
  if (!m) return null;
  const { created_at: _created, ...rest } = m;
  return rest;
}

export type MyWorkspace = { orgId: string; name: string; role: string };

/** Every workspace the user belongs to, oldest first — for the switcher. */
export async function listMyWorkspaces(userId: string): Promise<MyWorkspace[]> {
  return (await membershipsOf(userId))
    .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""))
    .map((m) => ({
      orgId: m.org_id,
      name: m.organizations?.name ?? "Workspace",
      role: m.role,
    }));
}
