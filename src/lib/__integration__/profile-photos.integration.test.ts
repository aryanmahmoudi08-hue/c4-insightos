/**
 * Profile pictures end to end: a person uploads their own (straight to
 * storage, then setMyProfilePhoto, as Settings does), people who share a
 * workspace with them can see it, and nobody else can see it or change it.
 *
 * Points the server code's SUPABASE_URL at the throwaway test database;
 * only runs when that database is on this machine.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { photoPathFor } from "../profile-photo";
import {
  adminClient,
  createTestWorkspace,
  teardownTestWorkspace,
  type TestWorkspace,
} from "./helpers";

const testUrl = process.env.TEST_SUPABASE_URL ?? "";
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(testUrl);
const BUCKET = "profile-photos";
// A 1x1 white JPEG.
const JPG = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  ),
  (c) => c.charCodeAt(0),
);
const jpg = () => new Blob([JPG], { type: "image/jpeg" });

describe.skipIf(!isLocal)("profile pictures", () => {
  const admin = adminClient();
  let me: TestWorkspace; // admin of workspace M
  let coworker: TestWorkspace; // admin of their own workspace, and a closer in M
  let stranger: TestWorkspace; // shares no workspace with me
  let setMyProfilePhoto: typeof import("../profile.server").setMyProfilePhoto;

  async function filesOf(userId: string) {
    const { data } = await admin.storage.from(BUCKET).list(userId);
    return (data ?? []).map((f) => `${userId}/${f.name}`);
  }
  async function avatarOf(userId: string) {
    const { data } = await admin.from("profiles").select("avatar_url").eq("id", userId).single();
    return data?.avatar_url ?? null;
  }

  beforeAll(async () => {
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY;
    ({ setMyProfilePhoto } = await import("../profile.server"));
    me = await createTestWorkspace(admin, "photo-me");
    coworker = await createTestWorkspace(admin, "photo-coworker");
    stranger = await createTestWorkspace(admin, "photo-stranger");
    const { error } = await admin
      .from("memberships")
      .insert({ org_id: me.orgId, user_id: coworker.userId, role: "closer" });
    if (error) throw new Error(error.message);
  });

  afterAll(async () => {
    for (const ws of [me, coworker, stranger]) {
      if (!ws) continue;
      const files = await filesOf(ws.userId);
      if (files.length) await admin.storage.from(BUCKET).remove(files);
      await teardownTestWorkspace(admin, ws);
    }
  });

  let firstPath: string;

  it("lets a person upload and set their own picture", async () => {
    firstPath = photoPathFor(me.userId, 1);
    const { error } = await me.userClient.storage
      .from(BUCKET)
      .upload(firstPath, jpg(), { contentType: "image/jpeg" });
    expect(error).toBeNull();
    const { photoUrl } = await setMyProfilePhoto(me.userId, firstPath);
    expect(await avatarOf(me.userId)).toBe(firstPath);
    const res = await fetch(photoUrl!);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPG);
  });

  it("shows it to people who share a workspace, and nobody else", async () => {
    const { error: coErr } = await coworker.userClient.storage.from(BUCKET).download(firstPath);
    expect(coErr).toBeNull();
    const { error: strErr } = await stranger.userClient.storage.from(BUCKET).download(firstPath);
    expect(strErr).not.toBeNull();
  });

  it("doesn't let anyone else upload, set or remove it", async () => {
    // Not into my folder...
    const { error: upErr } = await coworker.userClient.storage
      .from(BUCKET)
      .upload(photoPathFor(me.userId, 2), jpg(), { contentType: "image/jpeg" });
    expect(upErr).not.toBeNull();
    // ...not by deleting my file...
    await coworker.userClient.storage.from(BUCKET).remove([firstPath]);
    expect(await filesOf(me.userId)).toEqual([firstPath]);
    // ...and not by pointing their own profile at it.
    await expect(setMyProfilePhoto(coworker.userId, firstPath)).rejects.toThrow(/isn't yours/);
    expect(await avatarOf(coworker.userId)).toBeNull();
  });

  it("refuses a path that was never uploaded, and files that aren't images", async () => {
    await expect(setMyProfilePhoto(me.userId, photoPathFor(me.userId, 999))).rejects.toThrow(
      /didn't finish uploading/,
    );
    const { error } = await me.userClient.storage
      .from(BUCKET)
      .upload(
        photoPathFor(me.userId, 3),
        new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/svg+xml" }),
        { contentType: "image/svg+xml" },
      );
    expect(error).not.toBeNull();
  });

  it("removes the old upload when it's replaced or cleared", async () => {
    const next = photoPathFor(me.userId, 4);
    await me.userClient.storage.from(BUCKET).upload(next, jpg(), { contentType: "image/jpeg" });
    await setMyProfilePhoto(me.userId, next);
    expect(await filesOf(me.userId)).toEqual([next]);
    expect(await setMyProfilePhoto(me.userId, null)).toEqual({ photoUrl: null });
    expect(await filesOf(me.userId)).toEqual([]);
    expect(await avatarOf(me.userId)).toBeNull();
  });

  it("leaves a photo from an access request where it is", async () => {
    const applicantPath = `photo_me_${Date.now()}/1.jpg`;
    await admin.storage
      .from("applicant-photos")
      .upload(applicantPath, jpg(), { contentType: "image/jpeg" });
    await admin.from("profiles").update({ avatar_url: applicantPath }).eq("id", me.userId);
    try {
      const next = photoPathFor(me.userId, 5);
      await me.userClient.storage.from(BUCKET).upload(next, jpg(), { contentType: "image/jpeg" });
      await setMyProfilePhoto(me.userId, next);
      const { error } = await admin.storage.from("applicant-photos").download(applicantPath);
      expect(error).toBeNull();
    } finally {
      await admin.storage.from("applicant-photos").remove([applicantPath]);
    }
  });
});
