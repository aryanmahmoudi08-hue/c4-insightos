import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { pickWorkspace } from "./active-workspace";
import { requestedWorkspaceId } from "./active-workspace.server";
import { isIconPathFor, WORKSPACE_ICON_BUCKET } from "./workspace-icon";

type WorkspaceMembership = {
  org_id: string;
  role: string;
  /** Extra rep roles held on top of `role` (20261120090000_multi_role_members.sql). */
  additional_roles: string[];
  organizations: { id: string; name: string; slug: string; icon_path?: string | null } | null;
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

const MEMBERSHIP_COLS =
  "org_id, role, additional_roles, created_at, organizations(id, name, slug, icon_path)";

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

export type MyWorkspace = {
  orgId: string;
  name: string;
  role: string;
  /** A signed link to the workspace's icon, or null when it has none. */
  iconUrl: string | null;
};

/** Long enough for a working day; the switcher refetches well inside it. */
const ICON_URL_TTL_SECONDS = 60 * 60 * 8;

/** Signed links for icon paths; a path that fails to sign just has no icon. */
async function signIcons(paths: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  const { data, error } = await supabaseAdmin.storage
    .from(WORKSPACE_ICON_BUCKET)
    .createSignedUrls(paths, ICON_URL_TTL_SECONDS);
  if (error) return out; // initials instead of a broken switcher
  for (const e of data ?? []) if (e.path && e.signedUrl && !e.error) out.set(e.path, e.signedUrl);
  return out;
}

/** Every workspace the user belongs to, oldest first — for the switcher. */
export async function listMyWorkspaces(userId: string): Promise<MyWorkspace[]> {
  const ms = (await membershipsOf(userId)).sort((a, b) =>
    (a.created_at ?? "").localeCompare(b.created_at ?? ""),
  );
  const urls = await signIcons(
    ms.map((m) => m.organizations?.icon_path).filter((p): p is string => !!p),
  );
  return ms.map((m) => ({
    orgId: m.org_id,
    name: m.organizations?.name ?? "Workspace",
    role: m.role,
    iconUrl: (m.organizations?.icon_path && urls.get(m.organizations.icon_path)) || null,
  }));
}

/**
 * Sets (or with null, clears) the icon of the workspace the caller is in.
 * The browser uploads the file first (the bucket only lets this workspace's
 * owners and admins write to its folder); this checks the path is in this
 * workspace's folder and the file is really there, saves it, and removes
 * the icon it replaces.
 */
export async function setWorkspaceIcon(
  userId: string,
  path: string | null,
  requested: string | null = requestedWorkspaceId(),
): Promise<{ iconUrl: string | null }> {
  const m = await membershipFor(userId, requested);
  if (!m) throw new Error("No workspace — access not yet approved");
  if (m.role !== "owner" && m.role !== "admin") {
    throw new Error("Only this workspace's owners and admins can change its icon.");
  }
  const orgId = m.org_id;
  const bucket = supabaseAdmin.storage.from(WORKSPACE_ICON_BUCKET);
  if (path !== null) {
    if (!isIconPathFor(orgId, path)) throw new Error("That icon isn't from this workspace.");
    const name = path.slice(orgId.length + 1);
    const { data: found, error } = await bucket.list(orgId, { search: name, limit: 10 });
    if (error) throw new Error(error.message);
    if (!(found ?? []).some((f) => f.name === name)) {
      throw new Error("The icon didn't finish uploading. Try again.");
    }
  }
  const previous = m.organizations?.icon_path ?? null;
  // icon_path is ahead of the generated types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error: uErr } = await (supabaseAdmin as any)
    .from("organizations")
    .update({ icon_path: path, updated_at: new Date().toISOString() })
    .eq("id", orgId);
  if (uErr) throw new Error(uErr.message);
  // Best effort: a leftover old file costs a few KB, never a wrong icon.
  if (previous && previous !== path && isIconPathFor(orgId, previous)) {
    await bucket.remove([previous]);
  }
  return { iconUrl: path ? ((await signIcons([path])).get(path) ?? null) : null };
}
