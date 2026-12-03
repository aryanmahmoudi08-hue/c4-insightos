/**
 * The workspace file stores — win proof, applicant résumés, CopyOS images —
 * each keep a workspace's files under <org_id>/. Members of that workspace
 * can use them; nobody from another workspace can read, add or delete
 * anything there. The Daily Win form uploads without an account, but only
 * into a workspace that exists, and can't read anything back.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const anonKey = process.env.TEST_SUPABASE_PUBLISHABLE_KEY ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const png = () => new Blob([PNG], { type: "image/png" });
const pdf = () => new Blob(["%PDF-1.4\n%%EOF\n"], { type: "application/pdf" });

type Store = { bucket: string; file: () => Blob; type: string; sub?: string };
const STORES: Store[] = [
  { bucket: "win-proof", file: png, type: "image/png" },
  { bucket: "applicant-resumes", file: pdf, type: "application/pdf" },
  { bucket: "copy-swipes", file: png, type: "image/png", sub: "avatars/" },
];

describe.skipIf(!isLocal)("workspace file stores", () => {
  const admin = adminClient();
  const anon = createClient(testUrl, anonKey, { auth: { persistSession: false } });
  let mine: TestWorkspace; // admin of M
  let theirs: TestWorkspace; // admin of T, no access to M
  let closerId: string;
  let closer: ReturnType<typeof createClient>; // a closer in M
  const made: Array<[string, string]> = [];
  const pathIn = (s: Store, orgId: string, n: number) => `${orgId}/${s.sub ?? ""}${n}-file`;

  beforeAll(async () => {
    mine = await createTestWorkspace(admin, "files-mine");
    theirs = await createTestWorkspace(admin, "files-theirs");
    const email = `closer-${Date.now()}@example.test`;
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const { data: u } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    closerId = u.user!.id;
    await admin
      .from("memberships")
      .insert({ org_id: mine.orgId, user_id: closerId, role: "closer" } as never);
    const c = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const { data: s } = await c.auth.signInWithPassword({ email, password });
    closer = createClient(testUrl, anonKey, {
      global: { headers: { Authorization: `Bearer ${s.session!.access_token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
  });

  afterAll(async () => {
    for (const [bucket, path] of made) await admin.storage.from(bucket).remove([path]);
    if (closerId) await admin.auth.admin.deleteUser(closerId);
    if (mine) await teardownTestWorkspace(admin, mine);
    if (theirs) await teardownTestWorkspace(admin, theirs);
  });

  for (const s of STORES) {
    describe(s.bucket, () => {
      it("lets a member add and read their workspace's files", async () => {
        const path = pathIn(s, mine.orgId, 1);
        made.push([s.bucket, path]);
        const { error } = await closer.storage
          .from(s.bucket)
          .upload(path, s.file(), { contentType: s.type });
        expect(error).toBeNull();
        expect((await mine.userClient.storage.from(s.bucket).download(path)).error).toBeNull();
      });

      it("keeps another workspace out", async () => {
        const path = pathIn(s, mine.orgId, 1);
        expect(
          (await theirs.userClient.storage.from(s.bucket).download(path)).error,
        ).not.toBeNull();
        const { data: listed } = await theirs.userClient.storage.from(s.bucket).list(mine.orgId);
        expect(listed ?? []).toEqual([]);
        // Win proof takes uploads from anyone, as the Daily Win form has no
        // sign-in; adding a file still doesn't let them read or delete one.
        const extra = pathIn(s, mine.orgId, 2);
        made.push([s.bucket, extra]);
        const { error: upErr } = await theirs.userClient.storage
          .from(s.bucket)
          .upload(extra, s.file(), { contentType: s.type });
        expect([s.bucket, !!upErr]).toEqual([s.bucket, s.bucket !== "win-proof"]);
        await theirs.userClient.storage.from(s.bucket).remove([path]);
        expect((await admin.storage.from(s.bucket).download(path)).error).toBeNull();
      });

      it("keeps out anyone without an account", async () => {
        const path = pathIn(s, mine.orgId, 1);
        expect((await anon.storage.from(s.bucket).download(path)).error).not.toBeNull();
      });

      it("refuses a file outside any workspace's folder", async () => {
        const { error } = await mine.userClient.storage
          .from(s.bucket)
          .upload(`not-a-workspace/${s.sub ?? ""}3-file`, s.file(), { contentType: s.type });
        expect(error).not.toBeNull();
      });
    });
  }

  it("lets the Daily Win form upload proof without an account, into a real workspace only", async () => {
    const path = `${mine.orgId}/anon-proof.png`;
    made.push(["win-proof", path]);
    const { error } = await anon.storage
      .from("win-proof")
      .upload(path, png(), { contentType: "image/png" });
    expect(error).toBeNull();
    const fake = "00000000-0000-4000-8000-000000000000";
    const { error: fakeErr } = await anon.storage
      .from("win-proof")
      .upload(`${fake}/x.png`, png(), { contentType: "image/png" });
    expect(fakeErr).not.toBeNull();
  });

  it("lets only owners and admins delete win proof and résumés; members can manage CopyOS images", async () => {
    for (const s of STORES) {
      const path = pathIn(s, mine.orgId, 1);
      await closer.storage.from(s.bucket).remove([path]);
      const gone = !!(await admin.storage.from(s.bucket).download(path)).error;
      expect([s.bucket, gone]).toEqual([s.bucket, s.bucket === "copy-swipes"]);
      if (!gone) {
        await mine.userClient.storage.from(s.bucket).remove([path]);
        expect(!!(await admin.storage.from(s.bucket).download(path)).error).toBe(true);
      }
    }
  });

  it("only takes the right kinds of file", async () => {
    const svg = new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/svg+xml" });
    for (const bucket of ["win-proof", "copy-swipes", "applicant-resumes"]) {
      const { error } = await mine.userClient.storage
        .from(bucket)
        .upload(`${mine.orgId}/bad.svg`, svg, { contentType: "image/svg+xml" });
      expect([bucket, !!error]).toEqual([bucket, true]);
    }
  });
});
