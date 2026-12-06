/**
 * The "Unworked lead" manager alert, against a real migrated database: one
 * post per new pool lead nobody texted or dialed after the wait, naming whose
 * claim ran out; nothing for worked, DM, assigned, held or too-old leads; and
 * a second tick never posts twice. No subscription exists, so nothing leaves
 * the database: the fires and bus events are what's checked.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";
import { CLAIM_WINDOW_MS } from "../lead-claims";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("unworked lead alert", () => {
  const admin = adminClient();
  let ws: TestWorkspace;
  let ops: typeof import("../scheduler-ops.server");
  const envBefore = { ...process.env };
  const now = new Date();
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  const settings = { unworkedLeadMinutes: 15, timeZone: "America/New_York" } as Parameters<
    (typeof import("../scheduler-ops.server"))["fireUnworkedLeads"]
  >[1];

  async function lead(name: string, extra: Record<string, unknown>) {
    const { data, error } = await admin
      .from("leads")
      .insert({ org_id: ws.orgId, full_name: name, phone: "+14045550101", ...extra })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    ops = await import("../scheduler-ops.server");
    ws = await createTestWorkspace(admin, "unworked");
    await admin.from("profiles").upsert({ id: ws.userId, display_name: "Sam Rep" });
  });
  afterAll(async () => {
    process.env = envBefore;
    if (ws) await teardownTestWorkspace(admin, ws);
  });

  it("alerts once per unworked pool lead, and only those", async () => {
    const open = await lead("Open Olive", { created_at: ago(20) });
    const lapsed = await lead("Lapsed Leo", {
      created_at: ago(30),
      claimed_by: ws.userId,
      claimed_at: ago(20),
    });
    await lead("Fresh Fay", { created_at: ago(5) });
    await lead("Held Hal", {
      created_at: ago(30),
      claimed_by: ws.userId,
      claimed_at: new Date(now.getTime() - CLAIM_WINDOW_MS / 2).toISOString(),
    });
    await lead("Worked Will", {
      created_at: ago(30),
      claimed_by: ws.userId,
      claimed_at: ago(29),
      claim_worked_at: ago(28),
    });
    await lead("Dm Dee", { created_at: ago(30), dm_owned_via: "link" });
    await lead("Assigned Ash", { created_at: ago(30), assigned_setter_id: ws.userId });
    await lead("Ancient Ann", { created_at: ago(3 * 24 * 60) });

    expect(await ops.fireUnworkedLeads(ws.orgId, settings, now)).toBe(2);
    expect(await ops.fireUnworkedLeads(ws.orgId, settings, now)).toBe(0);

    const { data: events } = await admin
      .from("events")
      .select("subject_id, payload")
      .eq("org_id", ws.orgId)
      .eq("event_type", "lead.unworked");
    const byLead = new Map(
      ((events ?? []) as Array<{ subject_id: string; payload: Record<string, unknown> }>).map(
        (e) => [e.subject_id, e.payload],
      ),
    );
    expect([...byLead.keys()].sort()).toEqual([open, lapsed].sort());
    expect(byLead.get(open)).toMatchObject({
      lead_id: open,
      wait_minutes: 15,
      lapsed_claim_by: null,
      lead: { full_name: "Open Olive" },
    });
    expect(byLead.get(lapsed)).toMatchObject({ lapsed_claim_by: "Sam Rep" });
  });
});
