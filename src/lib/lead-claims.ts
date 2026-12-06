/**
 * Who a lead belongs to, and who may see and message it. Pure rules, no
 * database; the writes are in lead-claims.server.ts.
 *
 * A new lead sits in a pool every setter and dialer can see. The first one to
 * claim it, or to text or dial it, holds it. They then have CLAIM_WINDOW_MS
 * to actually reach out from Ascend OS (a dial from the dialer, a text from
 * the Inbox). If they don't, anyone may claim it from them. Once they have
 * reached out it is theirs, and only they, managers, and the closer or setter
 * on one of its calls can message it.
 *
 * DM leads are never in the pool: they belong to the setter whose link or
 * claim brought them in (dm-ownership.ts).
 *
 * A rep holds one lead at a time that they haven't reached out to yet, so
 * nobody can grab a handful and let them all go cold.
 */

export const CLAIM_WINDOW_MS = 5 * 60_000;
/** How far back the new-lead pool looks. */
export const POOL_DAYS = 14;

export const MANAGER_ROLES = ["owner", "admin", "sales_manager", "growth_ops"] as const;
/** The roles that claim new leads. */
export const CLAIM_ROLES = ["setter", "inbound_dialer"] as const;

export type ClaimLead = {
  claimed_by: string | null;
  claimed_at: string | null;
  claim_worked_at: string | null;
  dm_owned_via: string | null;
  dm_setter_name?: string | null;
  /** The DM setter's login, when they have one (set by dm-ownership). */
  assigned_setter_id: string | null;
};

export type ClaimState =
  | { state: "open" }
  /** A DM setter's lead. userId is null when that setter has no login. */
  | { state: "dm"; userId: string | null; name: string | null }
  /** Claimed, not reached out to yet, still inside the window. */
  | { state: "holding"; userId: string; expiresAt: string }
  /** Claimed, not reached out to, window over: anyone may claim it. */
  | { state: "expired"; userId: string }
  /** Reached out to, or handed over by a manager: theirs. */
  | { state: "owned"; userId: string };

export function claimState(lead: ClaimLead, now: Date = new Date()): ClaimState {
  if (lead.dm_owned_via)
    return { state: "dm", userId: lead.assigned_setter_id, name: lead.dm_setter_name ?? null };
  if (!lead.claimed_by) {
    // A setter assigned some other way (before claiming existed) still owns it.
    return lead.assigned_setter_id
      ? { state: "owned", userId: lead.assigned_setter_id }
      : { state: "open" };
  }
  if (lead.claim_worked_at) return { state: "owned", userId: lead.claimed_by };
  const at = lead.claimed_at ? new Date(lead.claimed_at).getTime() : 0;
  const expires = at + CLAIM_WINDOW_MS;
  return now.getTime() < expires
    ? { state: "holding", userId: lead.claimed_by, expiresAt: new Date(expires).toISOString() }
    : { state: "expired", userId: lead.claimed_by };
}

/** The person the lead belongs to right now, if anyone. */
export function ownerOf(s: ClaimState): string | null {
  return s.state === "open" ? null : s.userId;
}

export type Viewer = {
  userId: string;
  roles: readonly string[];
  /** Closer or setter on one of this lead's calls. */
  onACall: boolean;
};

export type LeadAccess = {
  /** May read the conversation. */
  canView: boolean;
  /** May text, dial or email them. */
  canMessage: boolean;
  /** Reaching out would claim the lead first. */
  claimsOnContact: boolean;
  /** Why not, in words for the rep. Null when they can. */
  reason: string | null;
};

const isManager = (roles: readonly string[]) =>
  roles.some((r) => (MANAGER_ROLES as readonly string[]).includes(r));
export const canClaim = (roles: readonly string[]) =>
  roles.some((r) => (CLAIM_ROLES as readonly string[]).includes(r));

export function leadAccess(
  lead: ClaimLead,
  viewer: Viewer,
  ownerName: string | null,
  now: Date = new Date(),
): LeadAccess {
  const s = claimState(lead, now);
  const who = ownerName ?? "another rep";
  const yes = (claimsOnContact = false): LeadAccess => ({
    canView: true,
    canMessage: true,
    claimsOnContact,
    reason: null,
  });
  const readOnly = viewer.roles.length > 0 && viewer.roles.every((r) => r === "viewer");
  if (readOnly)
    return {
      canView: true,
      canMessage: false,
      claimsOnContact: false,
      reason: "Viewers can't message leads.",
    };
  if (ownerOf(s) === viewer.userId) return yes();
  // A manager who also sets or dials claims new leads like any rep.
  if (isManager(viewer.roles))
    return yes((s.state === "open" || s.state === "expired") && canClaim(viewer.roles));
  if (viewer.onACall) return yes();

  switch (s.state) {
    case "dm":
      return {
        canView: false,
        canMessage: false,
        claimsOnContact: false,
        reason: `DM lead, ${s.name ? `${s.name}'s` : "a setter's"}. Only they or a manager can message them.`,
      };
    case "holding":
      return {
        canView: false,
        canMessage: false,
        claimsOnContact: false,
        reason: `${who} claimed this lead. If they don't reach out within 5 minutes, you can claim it.`,
      };
    case "owned":
      return {
        canView: false,
        canMessage: false,
        claimsOnContact: false,
        reason: `${who}'s lead.`,
      };
    case "open":
    case "expired":
      return canClaim(viewer.roles)
        ? yes(true)
        : {
            canView: false,
            canMessage: false,
            claimsOnContact: false,
            reason: "New leads are claimed by setters and dialers.",
          };
  }
}

/** Whether this lead can be claimed right now (by someone other than its holder). */
export function isClaimable(lead: ClaimLead, now: Date = new Date()): boolean {
  const s = claimState(lead, now).state;
  return s === "open" || s === "expired";
}

/** Seconds left on a holding claim, for the countdown. */
export function secondsLeft(s: ClaimState, now: Date = new Date()): number | null {
  if (s.state !== "holding") return null;
  return Math.max(0, Math.ceil((new Date(s.expiresAt).getTime() - now.getTime()) / 1000));
}

/** Default minutes a new pool lead may wait for a first text or dial before
 *  managers are told (Settings -> Notifications). */
export const UNWORKED_ALERT_MINUTES = 15;

/**
 * Whether managers should hear that nobody has reached out to this new lead:
 * it's a pool lead (not a DM lead, no setter assigned), `waitMs` have passed
 * since it came in, nobody has dialed or texted it from Ascend OS, and nobody
 * is inside a claim window on it right now (a rep who just claimed it still
 * has their five minutes). `lapsedClaimBy` is the rep whose claim ran out
 * without reaching out, when there is one. Null = no alert.
 */
export function unworkedAlert(
  lead: ClaimLead & { created_at: string },
  waitMs: number,
  now: Date = new Date(),
): { lapsedClaimBy: string | null } | null {
  if (lead.dm_owned_via || lead.assigned_setter_id || lead.claim_worked_at) return null;
  if (now.getTime() - new Date(lead.created_at).getTime() < waitMs) return null;
  const s = claimState(lead, now);
  if (s.state === "open") return { lapsedClaimBy: null };
  if (s.state === "expired") return { lapsedClaimBy: s.userId };
  return null;
}
