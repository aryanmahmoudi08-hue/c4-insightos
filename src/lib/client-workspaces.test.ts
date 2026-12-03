import { describe, expect, it } from "vitest";
import { inviteState, nameMatches, normalizeInviteEmail, workspaceSlug } from "./client-workspaces";

describe("client workspace helpers", () => {
  it("normalizes invite emails and rejects non-emails", () => {
    expect(normalizeInviteEmail("  Owner@Client.COM ")).toBe("owner@client.com");
    expect(normalizeInviteEmail("not an email")).toBeNull();
    expect(normalizeInviteEmail("a@b")).toBeNull();
    expect(normalizeInviteEmail("two words@x.com")).toBeNull();
  });

  it("makes a URL-safe slug with a suffix", () => {
    expect(workspaceSlug("Café Growth Co.", "a1b2")).toBe("cafe-growth-co-a1b2");
    expect(workspaceSlug("!!!", "zz")).toBe("workspace-zz");
    expect(workspaceSlug("x".repeat(60), "s")).toBe(`${"x".repeat(40)}-s`);
  });

  it("reads an invite's state", () => {
    expect(inviteState({ claimed_at: null, revoked_at: null })).toBe("waiting");
    expect(inviteState({ claimed_at: "2026-12-02", revoked_at: null })).toBe("joined");
    expect(inviteState({ claimed_at: null, revoked_at: "2026-12-02" })).toBe("cancelled");
  });
});

describe("confirming a workspace delete", () => {
  it("matches the name however it's spaced or capitalised", () => {
    expect(nameMatches("Northside Coaching", "Northside Coaching")).toBe(true);
    expect(nameMatches("  northside   coaching ", "Northside Coaching")).toBe(true);
  });
  it("never matches an empty box or a different name", () => {
    expect(nameMatches("", "")).toBe(false);
    expect(nameMatches("   ", "Northside Coaching")).toBe(false);
    expect(nameMatches("Northside", "Northside Coaching")).toBe(false);
  });
});
