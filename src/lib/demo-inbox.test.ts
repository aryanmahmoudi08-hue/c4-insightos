import { describe, expect, it } from "vitest";
import { buildDemoInbox, isDemoLeadId } from "./demo-inbox";
import { preReplyIssues } from "./comms/sms-rules";

const now = new Date("2026-12-06T18:00:00Z");
const me = { id: "user-me", name: "You" };
const inbox = buildDemoInbox(me, now);
const names = (view: "new" | "mine" | "all") => inbox.rows(view).map((r) => r.name);

describe("buildDemoInbox", () => {
  it("fills the New tab with pool leads in each claim state, newest first", () => {
    const rows = inbox.rows("new");
    expect(rows.map((r) => [r.name, r.claim.state])).toEqual([
      ["Chris Okafor", "open"],
      ["Priya Shah", "holding"],
      ["Tom Becker", "expired"],
    ]);
    expect(rows[1].claim.ownerName).toBe("Sam Rivera (Demo)");
  });

  it("puts your own leads under Mine, and only yours", () => {
    expect(names("mine").sort()).toEqual(["Dana Reed", "Ellie Novak", "Maya Lopez"]);
    for (const r of inbox.rows("mine"))
      expect(r.claim.state !== "open" && r.claim.state !== "dm" && r.claim.userId).toBe(me.id);
  });

  it("lists every lead with a conversation under All, latest message first", () => {
    const rows = inbox.rows("all");
    expect(rows.map((r) => r.name)).toEqual([
      "Jamal Price",
      "Maya Lopez",
      "Dana Reed",
      "Ellie Novak",
    ]);
    expect(rows[0].preview).toBe("sorry something came up at work, can we do friday?");
    expect(rows.find((r) => r.name === "Ellie Novak")?.preview).toMatch(/^Re: Your application · /);
  });

  it("only uses demo lead ids", () => {
    for (const v of ["new", "mine", "all"] as const)
      for (const r of inbox.rows(v)) expect(isDemoLeadId(r.leadId)).toBe(true);
    expect(isDemoLeadId("1b2c3d4e-0000-4000-8000-000000000000")).toBe(false);
  });

  it("builds each thread through the real journey, with the money on file", () => {
    const dana = inbox.conversation("demo-lead-dana")!;
    expect(dana.thread!.summary.paidCents).toBe(300_000);
    expect(dana.thread!.summary.contractCents).toBe(600_000);
    expect(dana.thread!.steps.map((s) => s.title)).toContain("Closed on the call");
    expect(dana.access.canMessage).toBe(true);
  });

  it("matches what a rep may do in each state", () => {
    const priya = inbox.conversation("demo-lead-priya")!;
    expect(priya.access.canMessage).toBe(false);
    expect(priya.access.reason).toMatch(/Sam Rivera/);
    const tom = inbox.conversation("demo-lead-tom")!;
    expect(tom.access.claimsOnContact).toBe(true);
    const alex = inbox.conversation("demo-lead-alex")!;
    expect(alex.claim.state).toBe("dm");
    expect(inbox.conversation("demo-lead-ellie")!.thread!.optedOut).toBe(true);
    expect(inbox.conversation("no-such-lead")).toBeNull();
  });

  it("never shows a first text the real rules would refuse", () => {
    for (const r of inbox.rows("all")) {
      const msgs = inbox.conversation(r.leadId)!.thread!.messages;
      const firstReply = msgs.find((m) => m.kind === "text" && m.direction === "inbound");
      for (const m of msgs)
        if (
          m.kind === "text" &&
          m.direction === "outbound" &&
          (!firstReply || m.at < firstReply.at)
        )
          expect(preReplyIssues(m.body ?? "", false)).toEqual([]);
    }
  });
});
