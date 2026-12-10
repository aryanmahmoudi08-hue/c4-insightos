import { randomBytes } from "crypto";
import { CHANNEL_IDS } from "./content-dash/channels";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  inviteState,
  nameMatches,
  normalizeInviteEmail,
  workspaceSlug,
  type ClientWorkspaceRow,
} from "./client-workspaces";

// operator_orgs / workspace_invites are ahead of the generated types, and the
// db is injectable so these can run against a throwaway database in tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const admin = supabaseAdmin as Db;

/** True when the user is an owner or admin of an operator workspace. */
export async function isOperator(userId: string, db: Db = admin): Promise<boolean> {
  const { data: ops, error: oErr } = await db.from("operator_orgs").select("org_id");
  if (oErr) throw new Error(oErr.message);
  const orgIds = (ops ?? []).map((o: { org_id: string }) => o.org_id);
  if (!orgIds.length) return false;
  const { data, error } = await db
    .from("memberships")
    .select("id")
    .eq("user_id", userId)
    .in("org_id", orgIds)
    .in("role", ["owner", "admin"])
    .limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

async function requireOperator(userId: string, db: Db) {
  if (!(await isOperator(userId, db))) {
    throw new Error("Only Ascend's owners and admins can set up client workspaces.");
  }
}

/** The auth user with this email, if any (case-insensitive). */
async function userIdForEmail(email: string, db: Db): Promise<string | null> {
  // auth.users isn't reachable through PostgREST; page through the admin API.
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const users = (data?.users ?? []) as Array<{ id: string; email?: string | null }>;
    const hit = users.find((u) => (u.email ?? "").toLowerCase() === email);
    if (hit) return hit.id;
    if (users.length < 200) return null;
  }
  return null;
}

export async function listClientWorkspaces(
  userId: string,
  db: Db = admin,
): Promise<{ isOperator: boolean; rows: ClientWorkspaceRow[] }> {
  if (!(await isOperator(userId, db))) return { isOperator: false, rows: [] };
  const { data, error } = await db
    .from("workspace_invites")
    .select("id, org_id, email, created_at, claimed_at, revoked_at, organizations(name)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  const invites = (data ?? []) as Array<{
    id: string;
    org_id: string;
    email: string;
    created_at: string;
    claimed_at: string | null;
    revoked_at: string | null;
    organizations: { name: string } | null;
  }>;
  const orgIds = [...new Set(invites.map((i) => i.org_id))];
  const counts = new Map<string, number>();
  if (orgIds.length) {
    const { data: ms, error: mErr } = await db
      .from("memberships")
      .select("org_id")
      .in("org_id", orgIds);
    if (mErr) throw new Error(mErr.message);
    for (const m of (ms ?? []) as Array<{ org_id: string }>)
      counts.set(m.org_id, (counts.get(m.org_id) ?? 0) + 1);
  }
  return {
    isOperator: true,
    rows: invites.map((i) => ({
      inviteId: i.id,
      orgId: i.org_id,
      orgName: i.organizations?.name ?? "Workspace",
      email: i.email,
      state: inviteState(i),
      createdAt: i.created_at,
      claimedAt: i.claimed_at,
      members: counts.get(i.org_id) ?? 0,
    })),
  };
}

/**
 * A new client workspace (with the operator who made it as an owner, beside
 * the client) and the invite for the client's owner. With `orgId`,
 * re-invites an existing client workspace (e.g. the first email was wrong)
 * instead of creating another.
 */
export async function createClientWorkspace(
  input: { name?: string; adminEmail: string; orgId?: string; channels?: string[] },
  userId: string,
  db: Db = admin,
): Promise<{ orgId: string; inviteId: string; existingUser: boolean }> {
  await requireOperator(userId, db);
  const email = normalizeInviteEmail(input.adminEmail);
  if (!email) throw new Error("That email doesn't look right.");

  const { data: open, error: openErr } = await db
    .from("workspace_invites")
    .select("id")
    .eq("email", email)
    .is("claimed_at", null)
    .is("revoked_at", null)
    .limit(1);
  if (openErr) throw new Error(openErr.message);
  if ((open ?? []).length) {
    throw new Error("That email already has an open invite. Cancel it first to change it.");
  }

  // Someone who already belongs to a workspace can't be moved by an invite
  // (one workspace per person), so say so now rather than leave it pending.
  const existingUserId = await userIdForEmail(email, db);
  if (existingUserId) {
    const { data: ms, error: mErr } = await db
      .from("memberships")
      .select("id")
      .eq("user_id", existingUserId)
      .limit(1);
    if (mErr) throw new Error(mErr.message);
    if ((ms ?? []).length) {
      throw new Error(
        "That email already belongs to a workspace. Use a different email for the client.",
      );
    }
  }

  let orgId = input.orgId ?? null;
  if (orgId) {
    // Re-invite: only a workspace this flow created, never an arbitrary one.
    const { data: prior, error } = await db
      .from("workspace_invites")
      .select("id")
      .eq("org_id", orgId)
      .limit(1);
    if (error) throw new Error(error.message);
    if (!(prior ?? []).length) throw new Error("That isn't a client workspace.");
    const { data: claimed, error: cErr } = await db
      .from("workspace_invites")
      .select("id")
      .eq("org_id", orgId)
      .not("claimed_at", "is", null)
      .limit(1);
    if (cErr) throw new Error(cErr.message);
    if ((claimed ?? []).length) {
      throw new Error("That workspace already has its owner. They can approve their own team.");
    }
  } else {
    const name = (input.name ?? "").trim();
    if (!name) throw new Error("Give the workspace a name.");
    if (name.length > 80) throw new Error("Keep the name under 80 characters.");
    // The social / ad channels the client uses (Content Command Center); left
    // unset when none were given, so the workspace picks them itself later.
    const channels = input.channels ? CHANNEL_IDS.filter((c) => input.channels!.includes(c)) : null;
    const { data: org, error } = await db
      .from("organizations")
      .insert({
        name,
        slug: workspaceSlug(name, randomBytes(3).toString("hex")),
        ...(channels ? { settings: { content_channels: { enabled: channels } } } : {}),
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    orgId = (org as { id: string }).id;
    // Whoever at Ascend sets it up is an owner too, so they can switch into
    // it (sidebar → workspace) to set it up and support the client.
    const { error: mErr } = await db
      .from("memberships")
      .insert({ org_id: orgId, user_id: userId, role: "owner" });
    if (mErr) {
      await db.from("organizations").delete().eq("id", orgId);
      throw new Error(mErr.message);
    }
  }

  const { data: invite, error: iErr } = await db
    .from("workspace_invites")
    .insert({ org_id: orgId, email, role: "owner", created_by: userId })
    .select("id")
    .single();
  if (iErr) throw new Error(iErr.message);
  return { orgId: orgId!, inviteId: (invite as { id: string }).id, existingUser: !!existingUserId };
}

export async function cancelWorkspaceInvite(inviteId: string, userId: string, db: Db = admin) {
  await requireOperator(userId, db);
  const { data, error } = await db
    .from("workspace_invites")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", inviteId)
    .is("claimed_at", null)
    .is("revoked_at", null)
    .select("id");
  if (error) throw new Error(error.message);
  if (!(data ?? []).length) throw new Error("That invite was already used or cancelled.");
  return { ok: true };
}

/**
 * At sign-in, for someone with no workspace: if their verified email has an
 * open invite, make them that workspace's owner (it's their business: they
 * approve their team and their payments). Claimed atomically, so the
 * same invite can't be used twice. Returns whether a membership was made.
 */
export async function claimWorkspaceInvite(userId: string, db: Db = admin): Promise<boolean> {
  const { data: u, error: uErr } = await db.auth.admin.getUserById(userId);
  if (uErr || !u?.user) return false;
  const email = normalizeInviteEmail(u.user.email ?? "");
  // An unconfirmed email proves nothing about who owns the address.
  if (!email || !u.user.email_confirmed_at) return false;

  const { data: invites, error } = await db
    .from("workspace_invites")
    .select("id, org_id, role")
    .eq("email", email)
    .is("claimed_at", null)
    .is("revoked_at", null)
    .limit(1);
  if (error || !(invites ?? []).length) return false;
  const invite = invites[0] as { id: string; org_id: string; role: string };

  const { data: claimed, error: cErr } = await db
    .from("workspace_invites")
    .update({ claimed_by: userId, claimed_at: new Date().toISOString() })
    .eq("id", invite.id)
    .is("claimed_at", null)
    .is("revoked_at", null)
    .select("id");
  if (cErr || !(claimed ?? []).length) return false;

  const { error: mErr } = await db
    .from("memberships")
    .insert({ org_id: invite.org_id, user_id: userId, role: invite.role });
  if (mErr) {
    // Give the invite back so a retry can work.
    await db
      .from("workspace_invites")
      .update({ claimed_by: null, claimed_at: null })
      .eq("id", invite.id);
    console.error("[workspace-invite] membership insert", mErr.message);
    return false;
  }
  return true;
}

/** Stores that keep a workspace's files under <org_id>/. */
const WORKSPACE_FILE_BUCKETS = [
  "workspace-icons",
  "call-contracts",
  "win-proof",
  "applicant-resumes",
  "copy-swipes",
];

/** Every file under a folder, subfolders included. */
async function filesUnder(db: Db, bucket: string, folder: string): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.storage.from(bucket).list(folder, { limit: 1000, offset });
    if (error) throw new Error(error.message);
    const entries = (data ?? []) as Array<{ name: string; id: string | null }>;
    for (const e of entries) {
      const path = `${folder}/${e.name}`;
      // Folders come back without an id.
      if (e.id) out.push(path);
      else out.push(...(await filesUnder(db, bucket, path)));
    }
    if (entries.length < 1000) return out;
  }
}

/** What deleting this workspace would remove, for the confirmation. */
export type WorkspaceDeletionPreview = {
  orgId: string;
  name: string;
  members: number;
  leads: number;
  calls: number;
  payments: number;
};

/**
 * The checks every delete goes through: the caller is one of Ascend's
 * operators, an owner of this workspace, and it isn't Ascend's own.
 */
async function deletableWorkspace(orgId: string, userId: string, db: Db) {
  await requireOperator(userId, db);
  const { data: org, error } = await db
    .from("organizations")
    .select("id, name")
    .eq("id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!org) throw new Error("That workspace doesn't exist.");
  const { data: own, error: mErr } = await db
    .from("memberships")
    .select("id")
    .eq("org_id", orgId)
    .eq("user_id", userId)
    .eq("role", "owner")
    .limit(1);
  if (mErr) throw new Error(mErr.message);
  if (!(own ?? []).length) throw new Error("Only an owner of that workspace can delete it.");
  const { data: op, error: oErr } = await db
    .from("operator_orgs")
    .select("org_id")
    .eq("org_id", orgId)
    .limit(1);
  if (oErr) throw new Error(oErr.message);
  if ((op ?? []).length) throw new Error("Ascend's own workspace can't be deleted.");
  return org as { id: string; name: string };
}

async function countIn(db: Db, table: string, orgId: string): Promise<number> {
  const { count, error } = await db
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("org_id", orgId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function previewWorkspaceDeletion(
  orgId: string,
  userId: string,
  db: Db = admin,
): Promise<WorkspaceDeletionPreview> {
  const org = await deletableWorkspace(orgId, userId, db);
  const [members, leads, calls, payments] = await Promise.all(
    ["memberships", "leads", "calls", "payments"].map((t) => countIn(db, t, orgId)),
  );
  return { orgId, name: org.name, members, leads, calls, payments };
}

/**
 * Deletes a client workspace and everything in it, for good. The caller
 * must be an operator and an owner of it, and must have typed its name.
 * Logged in the operator's own workspace, since the deleted one's log goes
 * with it.
 */
export async function deleteClientWorkspace(
  orgId: string,
  confirmName: string,
  userId: string,
  db: Db = admin,
): Promise<{ ok: true }> {
  const before = await previewWorkspaceDeletion(orgId, userId, db);
  if (!nameMatches(confirmName, before.name)) {
    throw new Error(`Type the workspace's name, ${before.name}, to delete it.`);
  }
  const { error } = await db.rpc("delete_workspace", { _org_id: orgId });
  if (error) throw new Error(error.message);

  // Files are stored under the workspace's id; best effort, the rows are gone.
  for (const bucket of WORKSPACE_FILE_BUCKETS) {
    try {
      const paths = await filesUnder(db, bucket, orgId);
      for (let i = 0; i < paths.length; i += 500) {
        await db.storage.from(bucket).remove(paths.slice(i, i + 500));
      }
    } catch {
      // a leftover file is unreachable without its workspace
    }
  }

  const { data: ops } = await db.from("operator_orgs").select("org_id");
  const { data: home } = await db
    .from("memberships")
    .select("org_id")
    .eq("user_id", userId)
    .in(
      "org_id",
      (ops ?? []).map((o: { org_id: string }) => o.org_id),
    )
    .in("role", ["owner", "admin"])
    .order("created_at")
    .limit(1);
  const logOrg = (home ?? [])[0]?.org_id;
  if (logOrg) {
    const { orgId: _id, ...counts } = before;
    await db.from("access_audit_log").insert({
      org_id: logOrg,
      actor_user_id: userId,
      action: "workspace_deleted",
      detail: { deleted_org_id: orgId, ...counts },
    });
  }
  return { ok: true };
}
