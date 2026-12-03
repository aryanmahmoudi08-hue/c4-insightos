/**
 * Deleting a client workspace: only an Ascend operator who owns it, only
 * after typing its name, never Ascend's own — and when it goes, everything
 * in it goes, including tables whose org_id has no foreign key.
 *
 * Points the server code's SUPABASE_URL at the throwaway test database;
 * only runs when that database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);
// A 1x1 transparent PNG.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

describe.skipIf(!isLocal)("deleting a client workspace", () => {
  const admin = adminClient();
  let ascend: TestWorkspace;
  let elsewhere: TestWorkspace; // a workspace the operator isn't in
  let clientOrgId: string;
  let clientOwnerId: string;
  const NAME = "Doomed Coaching Co";
  let mod: typeof import("../client-workspaces.server");

  async function exists(table: string, orgId: string) {
    const { count } = await admin
      .from(table as never)
      .select("id", { count: "exact", head: true })
      .eq(table === "organizations" ? "id" : "org_id", orgId);
    return (count ?? 0) > 0;
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    mod = await import("../client-workspaces.server");
    ascend = await createTestWorkspace(admin, "del-operator");
    await admin.from("operator_orgs").insert({ org_id: ascend.orgId } as never);
    elsewhere = await createTestWorkspace(admin, "del-elsewhere");

    ({ orgId: clientOrgId } = await mod.createClientWorkspace(
      { name: NAME, adminEmail: `owner-${Date.now()}@doomed.example.test` },
      ascend.userId,
      admin,
    ));
    // The client's own owner (not an operator), already joined.
    const { data: u, error: uErr } = await admin.auth.admin.createUser({
      email: `doomed-owner-${Date.now()}@example.test`,
      password: `Test-${Math.random().toString(36).slice(2, 12)}!`,
      email_confirm: true,
    });
    if (uErr || !u.user) throw new Error(uErr?.message);
    clientOwnerId = u.user.id;
    await admin
      .from("memberships")
      .insert({ org_id: clientOrgId, user_id: clientOwnerId, role: "owner" } as never);

    // Something in a table that cascades, and in ones that don't.
    const seeds: Array<[string, Record<string, unknown>]> = [
      [
        "leads",
        { org_id: clientOrgId, full_name: "Doomed Lead", email: "lead@doomed.example.test" },
      ],
      ["team_members", { org_id: clientOrgId, name: "Doomed Rep", role: "closer" }],
      ["setter_activity", { org_id: clientOrgId, team_member_name: "Doomed Rep" }],
    ];
    for (const [table, row] of seeds) {
      const { error } = await admin.from(table as never).insert(row as never);
      if (error) throw new Error(`seed ${table}: ${error.message}`);
    }
    await admin
      .from("organizations")
      .update({ icon_path: `${clientOrgId}/icon-1.png` } as never)
      .eq("id", clientOrgId);
    const { error: upErr } = await admin.storage
      .from("workspace-icons")
      .upload(`${clientOrgId}/icon-1.png`, new Blob([PNG], { type: "image/png" }), {
        contentType: "image/png",
      });
    if (upErr) throw new Error(upErr.message);
    // A file in a subfolder, the way CopyOS stores client photos.
    const { error: subErr } = await admin.storage
      .from("copy-swipes")
      .upload(`${clientOrgId}/avatars/face.png`, new Blob([PNG], { type: "image/png" }), {
        contentType: "image/png",
      });
    if (subErr) throw new Error(subErr.message);
  });

  afterAll(async () => {
    if (clientOrgId) {
      await admin.from("organizations").delete().eq("id", clientOrgId);
      await admin.storage.from("workspace-icons").remove([`${clientOrgId}/icon-1.png`]);
    }
    if (clientOwnerId) await admin.auth.admin.deleteUser(clientOwnerId);
    if (elsewhere) await teardownTestWorkspace(admin, elsewhere);
    if (ascend) await teardownTestWorkspace(admin, ascend);
  });

  it("says what would be deleted", async () => {
    expect(await mod.previewWorkspaceDeletion(clientOrgId, ascend.userId, admin)).toEqual({
      orgId: clientOrgId,
      name: NAME,
      members: 2,
      leads: 1,
      calls: 0,
      payments: 0,
    });
  });

  it("refuses without the workspace's name typed", async () => {
    await expect(mod.deleteClientWorkspace(clientOrgId, "", ascend.userId, admin)).rejects.toThrow(
      /Type the workspace's name/,
    );
    await expect(
      mod.deleteClientWorkspace(clientOrgId, "Doomed", ascend.userId, admin),
    ).rejects.toThrow(/Type the workspace's name/);
    expect(await exists("organizations", clientOrgId)).toBe(true);
  });

  it("refuses the client's own owner, who isn't one of Ascend's operators", async () => {
    await expect(
      mod.deleteClientWorkspace(clientOrgId, NAME, clientOwnerId, admin),
    ).rejects.toThrow(/Only Ascend/);
  });

  it("refuses a workspace the operator doesn't own", async () => {
    await expect(
      mod.previewWorkspaceDeletion(elsewhere.orgId, ascend.userId, admin),
    ).rejects.toThrow(/Only an owner/);
  });

  it("never deletes Ascend's own workspace", async () => {
    await admin
      .from("memberships")
      .update({ role: "owner" } as never)
      .eq("org_id", ascend.orgId)
      .eq("user_id", ascend.userId);
    try {
      await expect(
        mod.deleteClientWorkspace(
          ascend.orgId,
          "Integration Test — del-operator",
          ascend.userId,
          admin,
        ),
      ).rejects.toThrow(/Ascend's own workspace/);
      // Not even through the database function directly.
      const { error } = await admin.rpc(
        "delete_workspace" as never,
        { _org_id: ascend.orgId } as never,
      );
      expect(error?.message).toMatch(/Ascend's own workspace/);
    } finally {
      await admin
        .from("memberships")
        .update({ role: "admin" } as never)
        .eq("org_id", ascend.orgId)
        .eq("user_id", ascend.userId);
    }
    expect(await exists("organizations", ascend.orgId)).toBe(true);
  });

  it("can't be called straight from a browser", async () => {
    const { error } = await ascend.userClient.rpc(
      "delete_workspace" as never,
      {
        _org_id: clientOrgId,
      } as never,
    );
    expect(error).not.toBeNull();
    expect(await exists("organizations", clientOrgId)).toBe(true);
  });

  it("deletes it and everything in it, and logs who did it", async () => {
    await mod.deleteClientWorkspace(clientOrgId, "  doomed coaching CO ", ascend.userId, admin);
    for (const table of [
      "organizations",
      "memberships",
      "leads",
      "workspace_invites",
      "team_members",
      "setter_activity",
    ]) {
      expect([table, await exists(table, clientOrgId)]).toEqual([table, false]);
    }
    const { data: files } = await admin.storage.from("workspace-icons").list(clientOrgId);
    expect(files ?? []).toEqual([]);
    const { data: sub } = await admin.storage.from("copy-swipes").list(`${clientOrgId}/avatars`);
    expect(sub ?? []).toEqual([]);
    const { data: log } = await admin
      .from("access_audit_log")
      .select("org_id, actor_user_id, action, detail")
      .eq("org_id", ascend.orgId)
      .eq("action", "workspace_deleted");
    expect(log).toEqual([
      {
        org_id: ascend.orgId,
        actor_user_id: ascend.userId,
        action: "workspace_deleted",
        detail: {
          deleted_org_id: clientOrgId,
          name: NAME,
          members: 2,
          leads: 1,
          calls: 0,
          payments: 0,
        },
      },
    ]);
    // Leaves other workspaces alone.
    expect(await exists("organizations", ascend.orgId)).toBe(true);
    expect(await exists("organizations", elsewhere.orgId)).toBe(true);
  });
});
