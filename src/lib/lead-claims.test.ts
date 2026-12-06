import { describe, expect, it } from "vitest";
import {
  CLAIM_WINDOW_MS,
  claimState,
  isClaimable,
  leadAccess,
  ownerOf,
  secondsLeft,
  unworkedAlert,
  type ClaimLead,
} from "./lead-claims";

const now = new Date("2026-12-06T15:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
const lead = (over: Partial<ClaimLead> = {}): ClaimLead => ({
  claimed_by: null,
  claimed_at: null,
  claim_worked_at: null,
  dm_owned_via: null,
  dm_setter_name: null,
  assigned_setter_id: null,
  ...over,
});
const dialer = (userId: string) => ({ userId, roles: ["inbound_dialer"], onACall: false });

describe("claimState", () => {
  it("a lead nobody has is open", () => {
    expect(claimState(lead(), now)).toEqual({ state: "open" });
  });

  it("a fresh claim is held for five minutes, then runs out", () => {
    const held = lead({ claimed_by: "u1", claimed_at: ago(60_000) });
    expect(claimState(held, now)).toMatchObject({ state: "holding", userId: "u1" });
    expect(secondsLeft(claimState(held, now), now)).toBe(240);
    const late = lead({ claimed_by: "u1", claimed_at: ago(CLAIM_WINDOW_MS + 1) });
    expect(claimState(late, now)).toEqual({ state: "expired", userId: "u1" });
  });

  it("reaching out makes it theirs, however long ago they claimed", () => {
    const worked = lead({
      claimed_by: "u1",
      claimed_at: ago(3600e3),
      claim_worked_at: ago(3590e3),
    });
    expect(claimState(worked, now)).toEqual({ state: "owned", userId: "u1" });
  });

  it("a DM lead belongs to its setter and never to the pool", () => {
    const dm = lead({ dm_owned_via: "link", dm_setter_name: "Jordan", assigned_setter_id: "s1" });
    expect(claimState(dm, now)).toEqual({ state: "dm", userId: "s1", name: "Jordan" });
    expect(isClaimable(dm, now)).toBe(false);
  });

  it("a setter assigned before claims existed still owns the lead", () => {
    expect(claimState(lead({ assigned_setter_id: "s1" }), now)).toEqual({
      state: "owned",
      userId: "s1",
    });
  });

  it("only open and run-out leads can be claimed", () => {
    expect(isClaimable(lead(), now)).toBe(true);
    expect(isClaimable(lead({ claimed_by: "u1", claimed_at: ago(10_000) }), now)).toBe(false);
    expect(isClaimable(lead({ claimed_by: "u1", claimed_at: ago(CLAIM_WINDOW_MS + 1) }), now)).toBe(
      true,
    );
    expect(ownerOf(claimState(lead(), now))).toBeNull();
  });
});

describe("leadAccess", () => {
  it("lets a dialer message a new lead, which claims it", () => {
    const a = leadAccess(lead(), dialer("u2"), null, now);
    expect(a).toMatchObject({ canView: true, canMessage: true, claimsOnContact: true });
  });

  it("keeps everyone else out while someone holds the lead", () => {
    const held = lead({ claimed_by: "u1", claimed_at: ago(60_000) });
    const a = leadAccess(held, dialer("u2"), "Maya", now);
    expect(a.canMessage).toBe(false);
    expect(a.canView).toBe(false);
    expect(a.reason).toContain("Maya claimed this lead");
    expect(leadAccess(held, dialer("u1"), "Maya", now)).toMatchObject({
      canMessage: true,
      claimsOnContact: false,
    });
  });

  it("opens a run-out claim to the next rep, and still lets its holder act", () => {
    const late = lead({ claimed_by: "u1", claimed_at: ago(CLAIM_WINDOW_MS + 1) });
    expect(leadAccess(late, dialer("u2"), "Maya", now)).toMatchObject({
      canMessage: true,
      claimsOnContact: true,
    });
    expect(leadAccess(late, dialer("u1"), "Maya", now)).toMatchObject({
      canMessage: true,
      claimsOnContact: false,
    });
  });

  it("never lets a dialer onto a DM lead", () => {
    const dm = lead({ dm_owned_via: "claim", dm_setter_name: "Jordan", assigned_setter_id: "s1" });
    const a = leadAccess(dm, dialer("u2"), "Jordan", now);
    expect(a).toMatchObject({ canView: false, canMessage: false });
    expect(a.reason).toContain("Jordan's");
    expect(
      leadAccess(dm, { userId: "s1", roles: ["setter"], onACall: false }, null, now).canMessage,
    ).toBe(true);
  });

  it("lets managers and the people on the lead's calls in", () => {
    const owned = lead({ claimed_by: "u1", claimed_at: ago(1e6), claim_worked_at: ago(9e5) });
    expect(
      leadAccess(owned, { userId: "m", roles: ["sales_manager"], onACall: false }, null, now),
    ).toMatchObject({ canMessage: true, claimsOnContact: false });
    expect(
      leadAccess(owned, { userId: "c", roles: ["closer"], onACall: true }, null, now).canMessage,
    ).toBe(true);
    expect(
      leadAccess(owned, { userId: "c", roles: ["closer"], onACall: false }, "Maya", now).reason,
    ).toBe("Maya's lead.");
  });

  it("a manager who also dials claims new leads like a rep; one who doesn't just messages", () => {
    expect(
      leadAccess(
        lead(),
        { userId: "m", roles: ["admin", "inbound_dialer"], onACall: false },
        null,
        now,
      ),
    ).toMatchObject({ canMessage: true, claimsOnContact: true });
    expect(
      leadAccess(lead(), { userId: "m", roles: ["admin"], onACall: false }, null, now),
    ).toMatchObject({ canMessage: true, claimsOnContact: false });
  });

  it("leaves new leads to setters and dialers, and viewers read-only", () => {
    expect(
      leadAccess(lead(), { userId: "c", roles: ["closer"], onACall: false }, null, now).canMessage,
    ).toBe(false);
    expect(
      leadAccess(lead(), { userId: "v", roles: ["viewer"], onACall: false }, null, now),
    ).toMatchObject({ canView: true, canMessage: false });
  });
});

describe("unworkedAlert", () => {
  const WAIT = 15 * 60_000;
  const base = {
    claimed_by: null,
    claimed_at: null,
    claim_worked_at: null,
    dm_owned_via: null,
    assigned_setter_id: null,
  };
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("fires once a pool lead has waited past the wait with nobody reaching out", () => {
    expect(unworkedAlert({ ...base, created_at: ago(WAIT) }, WAIT, now)).toEqual({
      lapsedClaimBy: null,
    });
    expect(unworkedAlert({ ...base, created_at: ago(WAIT - 1000) }, WAIT, now)).toBeNull();
  });

  it("names the rep whose claim ran out without reaching out", () => {
    const lead = {
      ...base,
      created_at: ago(WAIT + 60_000),
      claimed_by: "u1",
      claimed_at: ago(CLAIM_WINDOW_MS + 1000),
    };
    expect(unworkedAlert(lead, WAIT, now)).toEqual({ lapsedClaimBy: "u1" });
  });

  it("waits while a rep is inside their claim window", () => {
    const lead = { ...base, created_at: ago(WAIT * 2), claimed_by: "u1", claimed_at: ago(60_000) };
    expect(unworkedAlert(lead, WAIT, now)).toBeNull();
  });

  it("never fires for worked, DM or assigned leads", () => {
    const old = ago(WAIT * 4);
    expect(
      unworkedAlert(
        { ...base, created_at: old, claimed_by: "u1", claimed_at: old, claim_worked_at: old },
        WAIT,
        now,
      ),
    ).toBeNull();
    expect(unworkedAlert({ ...base, created_at: old, dm_owned_via: "link" }, WAIT, now)).toBeNull();
    expect(
      unworkedAlert({ ...base, created_at: old, assigned_setter_id: "u2" }, WAIT, now),
    ).toBeNull();
  });
});
