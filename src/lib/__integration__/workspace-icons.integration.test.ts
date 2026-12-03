/**
 * Workspace icons end to end: an owner/admin uploads one the way the dialog
 * does (straight to storage, then setWorkspaceIcon), members see it, and
 * nobody can put an icon on, or read one from, a workspace that isn't theirs.
 *
 * Points the server code's SUPABASE_URL at the throwaway test database;
 * only runs when that database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { iconPathFor } from "../workspace-icon";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);
const BUCKET = "workspace-icons";
// A 1x1 transparent PNG.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const png = () => new Blob([PNG], { type: "image/png" });

describe.skipIf(!isLocal)("workspace icons", () => {
  const admin = adminClient();
  let a: TestWorkspace; // a's user is admin of A
  let b: TestWorkspace; // b's user is admin of B and a closer in A
  let setWorkspaceIcon: typeof import("../workspace.server").setWorkspaceIcon;
  let listMyWorkspaces: typeof import("../workspace.server").listMyWorkspaces;

  async function filesIn(orgId: string) {
    const { data } = await admin.storage.from(BUCKET).list(orgId);
    return (data ?? []).map((f) => `${orgId}/${f.name}`);
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    ({ setWorkspaceIcon, listMyWorkspaces } = await import("../workspace.server"));
    a = await createTestWorkspace(admin, "icon-a");
    b = await createTestWorkspace(admin, "icon-b");
    const { error } = await admin
      .from("memberships")
      .insert({ org_id: a.orgId, user_id: b.userId, role: "closer" });
    if (error) throw new Error(error.message);
  });

  afterAll(async () => {
    for (const ws of [a, b]) {
      if (!ws) continue;
      const files = await filesIn(ws.orgId);
      if (files.length) await admin.storage.from(BUCKET).remove(files);
      await teardownTestWorkspace(admin, ws);
    }
  });

  let firstPath: string;

  it("lets an admin upload an icon and set it", async () => {
    firstPath = iconPathFor(a.orgId, "image/png", 1);
    const { error } = await a.userClient.storage
      .from(BUCKET)
      .upload(firstPath, png(), { contentType: "image/png" });
    expect(error).toBeNull();
    const { iconUrl } = await setWorkspaceIcon(a.userId, firstPath, a.orgId);
    expect(iconUrl).toMatch(/^http/);
    const res = await fetch(iconUrl!);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it("shows it to every member in the switcher", async () => {
    const mine = await listMyWorkspaces(b.userId);
    const inA = mine.find((w) => w.orgId === a.orgId);
    const inB = mine.find((w) => w.orgId === b.orgId);
    expect(inA?.iconUrl).toMatch(/^http/);
    expect(inB?.iconUrl).toBeNull();
    const { error } = await b.userClient.storage.from(BUCKET).download(firstPath);
    expect(error).toBeNull(); // a member can read it directly too
  });

  it("doesn't let a member who isn't an owner or admin change it", async () => {
    const path = iconPathFor(a.orgId, "image/png", 2);
    const { error } = await b.userClient.storage
      .from(BUCKET)
      .upload(path, png(), { contentType: "image/png" });
    expect(error).not.toBeNull();
    await expect(setWorkspaceIcon(b.userId, firstPath, a.orgId)).rejects.toThrow(
      /owners and admins/,
    );
    await expect(setWorkspaceIcon(b.userId, null, a.orgId)).rejects.toThrow(/owners and admins/);
  });

  it("keeps everyone out of a workspace that isn't theirs", async () => {
    // A's admin isn't in B: can't upload there, can't read B's icon.
    const bPath = iconPathFor(b.orgId, "image/png", 3);
    const { error: upErr } = await a.userClient.storage
      .from(BUCKET)
      .upload(bPath, png(), { contentType: "image/png" });
    expect(upErr).not.toBeNull();
    await b.userClient.storage.from(BUCKET).upload(bPath, png(), { contentType: "image/png" });
    const { error: readErr } = await a.userClient.storage.from(BUCKET).download(bPath);
    expect(readErr).not.toBeNull();
    // ...and can't point A's icon at B's file.
    await expect(setWorkspaceIcon(a.userId, bPath, a.orgId)).rejects.toThrow(
      /isn't from this workspace/,
    );
    // Asking for B while not a member just acts on A, the one they're in.
    await expect(setWorkspaceIcon(a.userId, bPath, b.orgId)).rejects.toThrow(
      /isn't from this workspace/,
    );
  });

  it("refuses a path that was never uploaded, and files that aren't images", async () => {
    await expect(
      setWorkspaceIcon(a.userId, iconPathFor(a.orgId, "image/png", 999), a.orgId),
    ).rejects.toThrow(/didn't finish uploading/);
    const { error } = await a.userClient.storage
      .from(BUCKET)
      .upload(
        `${a.orgId}/icon-4.png`,
        new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/svg+xml" }),
        { contentType: "image/svg+xml" },
      );
    expect(error).not.toBeNull();
  });

  it("removes the old file when the icon is replaced or cleared", async () => {
    const next = iconPathFor(a.orgId, "image/png", 5);
    await a.userClient.storage.from(BUCKET).upload(next, png(), { contentType: "image/png" });
    await setWorkspaceIcon(a.userId, next, a.orgId);
    expect(await filesIn(a.orgId)).toEqual([next]);

    expect(await setWorkspaceIcon(a.userId, null, a.orgId)).toEqual({ iconUrl: null });
    expect(await filesIn(a.orgId)).toEqual([]);
    const { data } = await admin.from("organizations").select("icon_path").eq("id", a.orgId);
    expect(data).toEqual([{ icon_path: null }]);
  });
});
