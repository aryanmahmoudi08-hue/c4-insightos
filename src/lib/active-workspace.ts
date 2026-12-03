/**
 * Which workspace the app is showing, for people who belong to more than
 * one (Ascend's operators, who are also owners of each client's workspace).
 *
 * The choice lives in this browser and goes to the server with every server
 * function call as a header (see active-workspace-attacher.ts). The server
 * never trusts it: it only uses a workspace the caller is a member of, and
 * otherwise falls back to their oldest membership
 * (active-workspace.server.ts). Everyone with a single workspace never sees
 * any of this.
 */

export const ACTIVE_WORKSPACE_HEADER = "x-ascendos-workspace";
const STORAGE_KEY = "ascendos-active-workspace";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A well-formed workspace id, or null. */
export function cleanWorkspaceId(v: unknown): string | null {
  return typeof v === "string" && UUID.test(v.trim()) ? v.trim().toLowerCase() : null;
}

export function getActiveWorkspaceId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return cleanWorkspaceId(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function setActiveWorkspaceId(id: string | null) {
  if (typeof window === "undefined") return;
  try {
    const clean = cleanWorkspaceId(id);
    if (clean) window.localStorage.setItem(STORAGE_KEY, clean);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or blocked storage: the server falls back to the oldest
    // workspace, which is what a fresh session would show anyway.
  }
}

/**
 * The workspace to act in: the requested one when the caller belongs to it,
 * else their oldest membership. `memberships` must be the caller's own.
 */
export function pickWorkspace<T extends { org_id: string; created_at?: string | null }>(
  memberships: readonly T[],
  requested: string | null,
): T | null {
  if (!memberships.length) return null;
  const wanted = cleanWorkspaceId(requested);
  const hit = wanted ? memberships.find((m) => m.org_id.toLowerCase() === wanted) : undefined;
  if (hit) return hit;
  return [...memberships].sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""))[0];
}
