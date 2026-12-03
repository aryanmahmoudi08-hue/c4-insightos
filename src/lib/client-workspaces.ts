/**
 * New client workspaces, set up by the agency (see
 * 20261203130000_client_workspaces.sql). Pure helpers; the database work is
 * in client-workspaces.server.ts.
 */

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The form an invite email is stored and matched in, or null if it isn't
 *  an email. */
export function normalizeInviteEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return EMAIL.test(e) ? e : null;
}

/** A URL-safe slug for a new workspace. The suffix keeps two clients with
 *  the same name apart. */
export function workspaceSlug(name: string, suffix: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `${base || "workspace"}-${suffix}`;
}

export type InviteState = "waiting" | "joined" | "cancelled";

export function inviteState(i: {
  claimed_at: string | null;
  revoked_at: string | null;
}): InviteState {
  if (i.claimed_at) return "joined";
  if (i.revoked_at) return "cancelled";
  return "waiting";
}

export type ClientWorkspaceRow = {
  inviteId: string;
  orgId: string;
  orgName: string;
  email: string;
  state: InviteState;
  createdAt: string;
  claimedAt: string | null;
  members: number;
};

/**
 * Whether what was typed to confirm a delete is the workspace's name.
 * Spacing and case don't matter; an empty box never matches.
 */
export function nameMatches(typed: string, name: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return norm(typed) !== "" && norm(typed) === norm(name);
}
