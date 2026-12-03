/**
 * Photos attached to an access request: uploaded by someone with no account,
 * seen only by the admins of the workspace they applied to and, once
 * approved, by the person and their coworkers. Nobody else can see them,
 * and nobody can delete them.
 *
 * Only runs when the throwaway test database is on this machine.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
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
const BUCKET = "applicant-photos";
const JPG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);
const jpg = () => new Blob([JPG], { type: "image/jpeg" });
// Same as request-access.tsx.
const folderFor = (email: string) =>
  email
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "_");

describe.skipIf(!isLocal)("access-request photos", () => {
  const admin = adminClient();
  let target: TestWorkspace; // the workspace they apply to (its user is admin)
  let other: TestWorkspace; // some other workspace's admin
  const anon = createClient(testUrl, anonKey, { auth: { persistSession: false } });
  const stamp = Date.now();
  const applicantEmail = `applicant-${stamp}@example.test`;
  const photoPath = `${folderFor(applicantEmail)}/${stamp}.jpg`;
  const users: string[] = [];
  const paths: string[] = [photoPath];
  let requestId: string;

  async function canRead(client: SupabaseClient, path: string) {
    const { error } = await client.storage.from(BUCKET).download(path);
    return !error;
  }

  async function signUp(email: string) {
    const password = `Test-${Math.random().toString(36).slice(2, 12)}!`;
    const c = createClient(testUrl, anonKey, { auth: { persistSession: false } });
    const { data, error } = await c.auth.signUp({ email, password });
    if (error || !data.user) throw new Error(`sign-up: ${error?.message}`);
    users.push(data.user.id);
    const { data: s } = await c.auth.signInWithPassword({ email, password });
    return {
      id: data.user.id,
      client: createClient(testUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${s.session!.access_token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    };
  }

  beforeAll(async () => {
    target = await createTestWorkspace(admin, "photo-target");
    other = await createTestWorkspace(admin, "photo-other");
  });

  afterAll(async () => {
    await admin.storage.from(BUCKET).remove(paths);
    for (const id of users) await admin.auth.admin.deleteUser(id);
    if (target) await teardownTestWorkspace(admin, target);
    if (other) await teardownTestWorkspace(admin, other);
  });

  it("lets someone with no account upload a photo and apply with it", async () => {
    const { error } = await anon.storage
      .from(BUCKET)
      .upload(photoPath, jpg(), { contentType: "image/jpeg" });
    expect(error).toBeNull();
    const { data, error: rErr } = await anon.rpc("submit_membership_request", {
      _admin_email: target.email,
      _email: applicantEmail,
      _full_name: "Photo Applicant",
      _requested_role: "closer",
      _requested_roles: ["closer"],
      _phone: null,
      _photo_path: photoPath,
    } as never);
    expect(rErr).toBeNull();
    requestId = data as unknown as string;
  });

  it("shows it to the admins they applied to, and no one else", async () => {
    expect(await canRead(target.userClient, photoPath)).toBe(true);
    expect(await canRead(other.userClient, photoPath)).toBe(false);
    expect(await canRead(anon, photoPath)).toBe(false);
  });

  it("doesn't let anyone delete it", async () => {
    await target.userClient.storage.from(BUCKET).remove([photoPath]);
    await other.userClient.storage.from(BUCKET).remove([photoPath]);
    expect(await canRead(target.userClient, photoPath)).toBe(true);
  });

  it("won't show someone else's photo just because a request names it", async () => {
    // An applicant points their request at a photo in another person's folder.
    const victimPath = `${folderFor(`victim-${stamp}@example.test`)}/${stamp}.jpg`;
    paths.push(victimPath);
    await anon.storage.from(BUCKET).upload(victimPath, jpg(), { contentType: "image/jpeg" });
    const { error } = await anon.rpc("submit_membership_request", {
      _admin_email: target.email,
      _email: `sneaky-${stamp}@example.test`,
      _full_name: "Sneaky",
      _requested_role: "closer",
      _requested_roles: ["closer"],
      _phone: null,
      _photo_path: victimPath,
    } as never);
    expect(error).toBeNull();
    expect(await canRead(target.userClient, victimPath)).toBe(false);
  });

  it("once approved, shows it to the person and their coworkers only", async () => {
    const applicant = await signUp(applicantEmail);
    const { error } = await target.userClient.rpc("approve_membership_request", {
      _request_id: requestId,
      _role: "closer",
      _additional_roles: [],
    } as never);
    expect(error).toBeNull();
    const { data: p } = await admin
      .from("profiles")
      .select("avatar_url")
      .eq("id", applicant.id)
      .single();
    expect(p?.avatar_url).toBe(photoPath);

    expect(await canRead(applicant.client, photoPath)).toBe(true);
    // A coworker who isn't an admin can see it now too.
    const coworker = await signUp(`coworker-${stamp}@example.test`);
    expect(await canRead(coworker.client, photoPath)).toBe(false);
    await admin
      .from("memberships")
      .insert({ org_id: target.orgId, user_id: coworker.id, role: "setter" } as never);
    expect(await canRead(coworker.client, photoPath)).toBe(true);
    expect(await canRead(other.userClient, photoPath)).toBe(false);
  });
});
