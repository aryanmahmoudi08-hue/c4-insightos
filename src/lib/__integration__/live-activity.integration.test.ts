/**
 * The Live activity panel's "I'm on it" and lead holders, against a real
 * migrated database through each person's own RLS-scoped client: one
 * person holds an item at a time, a teammate trying to take it is told who
 * has it, only the holder (or a manager) can let it go, and someone outside
 * the workspace sees nothing.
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
import { getActivityContext, setActivityHandle } from "../live-activity.server";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);

describe.skipIf(!isLocal)("Live activity: I'm on it", () => {
  const admin = adminClient();
  let manager: TestWorkspace; // admin of the workspace
  let setter: TestWorkspace; // moved into the manager's workspace as a setter
  let outsider: TestWorkspace;
  let leadId: string;

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    manager = await createTestWorkspace(admin, "activity-mgr");
    setter = await createTestWorkspace(admin, "activity-setter");
    outsider = await createTestWorkspace(admin, "activity-outsider");
    // The setter belongs only to the manager's workspace.
    await admin.from("memberships").delete().eq("user_id", setter.userId);
    const { error: memErr } = await admin
      .from("memberships")
      .insert({ org_id: manager.orgId, user_id: setter.userId, role: "setter" });
    if (memErr) throw new Error(memErr.message);
    await admin.from("profiles").upsert([
      { id: manager.userId, display_name: "Morgan Manager" },
      { id: setter.userId, display_name: "Sam Setter" },
    ]);
    const { data: lead, error } = await admin
      .from("leads")
      .insert({
        org_id: manager.orgId,
        full_name: "Priya Shah",
        claimed_by: setter.userId,
        claimed_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    leadId = lead.id;
  });

  afterAll(async () => {
    for (const ws of [manager, setter, outsider]) if (ws) await teardownTestWorkspace(admin, ws);
    if (setter) await admin.auth.admin.deleteUser(setter.userId);
  });

  it("lets one person hold an item and tells a teammate who has it", async () => {
    expect(
      await setActivityHandle(setter.userClient, setter.userId, { itemKey: "evt-1", on: true }),
    ).toEqual({ ok: true });
    expect(
      await setActivityHandle(manager.userClient, manager.userId, { itemKey: "evt-1", on: true }),
    ).toEqual({ ok: false, heldBy: "Sam Setter" });

    const ctx = await getActivityContext(manager.userClient, manager.userId, {
      itemKeys: ["evt-1", "evt-2"],
      leadIds: [leadId],
    });
    expect(ctx).toMatchObject({
      orgId: manager.orgId,
      canAssign: true,
      canClaim: false,
      handles: [{ itemKey: "evt-1", userId: setter.userId, name: "Sam Setter" }],
    });
    expect(ctx?.leads[leadId]).toMatchObject({
      state: "holding",
      userId: setter.userId,
      name: "Sam Setter",
    });
    const setterCtx = await getActivityContext(setter.userClient, setter.userId, {
      itemKeys: [],
      leadIds: [],
    });
    expect(setterCtx).toMatchObject({ canClaim: true, canAssign: false });
  });

  it("only the holder or a manager can let it go", async () => {
    await setActivityHandle(setter.userClient, setter.userId, { itemKey: "evt-2", on: true });
    // An outsider's delete touches nothing (and they aren't in the workspace).
    await expect(
      setActivityHandle(outsider.userClient, outsider.userId, { itemKey: "evt-2", on: false }),
    ).resolves.toEqual({ ok: true });
    let ctx = await getActivityContext(manager.userClient, manager.userId, {
      itemKeys: ["evt-2"],
      leadIds: [],
    });
    expect(ctx?.handles.map((h) => h.itemKey)).toEqual(["evt-2"]);
    // A manager clears it.
    await setActivityHandle(manager.userClient, manager.userId, { itemKey: "evt-2", on: false });
    ctx = await getActivityContext(manager.userClient, manager.userId, {
      itemKeys: ["evt-2"],
      leadIds: [],
    });
    expect(ctx?.handles).toEqual([]);
  });

  it("shows an outsider nothing of the workspace", async () => {
    const ctx = await getActivityContext(outsider.userClient, outsider.userId, {
      itemKeys: ["evt-1"],
      leadIds: [leadId],
    });
    expect(ctx?.orgId).toBe(outsider.orgId);
    expect(ctx?.handles).toEqual([]);
    expect(ctx?.leads).toEqual({});
  });
});
