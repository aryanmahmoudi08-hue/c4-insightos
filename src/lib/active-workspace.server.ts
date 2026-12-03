/**
 * The workspace a server function acts in. Every helper that used to take
 * "the caller's first membership" (`.limit(1)`) goes through here, so a
 * person in several workspaces gets the one they picked — and never one
 * they aren't a member of. See active-workspace.ts.
 */
import { getRequest } from "@tanstack/react-start/server";
import { ACTIVE_WORKSPACE_HEADER, cleanWorkspaceId, pickWorkspace } from "./active-workspace";

/** The workspace the browser asked for, if this runs inside a request. */
export function requestedWorkspaceId(): string | null {
  try {
    return cleanWorkspaceId(getRequest()?.headers.get(ACTIVE_WORKSPACE_HEADER));
  } catch {
    return null; // not in a request (a cron job, a test)
  }
}

type Membership = { org_id: string; role: string; created_at: string | null };

/**
 * The caller's membership in the workspace to act in, or null when they
 * have none. Works with the request's RLS-scoped client (a user can read
 * their own memberships) or the service-role client.
 */
export async function activeMembership(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- request-scoped or service-role client, typed loosely like the helpers this replaces.
  db: any,
  userId: string,
  requested: string | null = requestedWorkspaceId(),
): Promise<Membership | null> {
  const { data, error } = await db
    .from("memberships")
    .select("org_id, role, created_at")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return pickWorkspace((data ?? []) as Membership[], requested);
}

/** The id of the workspace to act in; throws when there is none. */
export async function activeOrgId(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  userId: string,
): Promise<string> {
  const m = await activeMembership(db, userId);
  if (!m) throw new Error("No workspace — access not yet approved");
  return m.org_id;
}
