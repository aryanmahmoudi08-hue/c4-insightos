/**
 * Profile pictures: the rules the upload form, the server, the readers and
 * the profile-photos bucket (20261204110000_profile_photos.sql) share.
 *
 * profiles.avatar_url holds an object path. A photo someone uploaded
 * themselves lives in profile-photos as <user_id>/avatar-<ms>.jpg; a photo
 * carried over from their access request lives in applicant-photos.
 */

export const PROFILE_PHOTO_BUCKET = "profile-photos";
export const APPLICANT_PHOTO_BUCKET = "applicant-photos";
/** The picked file, before the browser shrinks it. */
export const MAX_PICKED_PHOTO_BYTES = 15 * 1024 * 1024;
/** Edge of the square the browser shrinks a photo to. */
export const PHOTO_EDGE_PX = 512;
const PICKABLE = ["image/png", "image/jpeg", "image/webp"];
export const PICKABLE_PHOTO_TYPES = PICKABLE;

const OWN_PHOTO = /^([0-9a-f-]{36})\/avatar-\d{1,16}\.jpg$/;

/** What's wrong with this file as a profile picture, or null. */
export function photoProblem(file: { type: string; size: number }): string | null {
  if (!PICKABLE.includes(file.type)) return "Use a PNG, JPG or WebP image.";
  if (file.size > MAX_PICKED_PHOTO_BYTES) return "That image is over 15 MB. Use a smaller one.";
  return null;
}

/** Where a new photo of this person is stored. */
export function photoPathFor(userId: string, now = Date.now()): string {
  return `${userId.toLowerCase()}/avatar-${now}.jpg`;
}

/** True only for a photo path in this person's own folder. */
export function isPhotoPathFor(userId: string, path: string): boolean {
  const m = OWN_PHOTO.exec(path);
  return !!m && m[1] === userId.toLowerCase();
}

/** Which bucket a profiles.avatar_url path lives in. */
export function avatarBucketFor(path: string): string {
  return OWN_PHOTO.test(path) ? PROFILE_PHOTO_BUCKET : APPLICANT_PHOTO_BUCKET;
}
