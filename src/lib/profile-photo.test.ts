import { describe, expect, it } from "vitest";
import {
  avatarBucketFor,
  isPhotoPathFor,
  MAX_PICKED_PHOTO_BYTES,
  photoPathFor,
  photoProblem,
} from "./profile-photo";

const ME = "33c55264-39ea-4473-8821-3c0d55dfe7ba";
const YOU = "e6870b52-5424-4c6b-9981-251594a454a2";

describe("profile photos", () => {
  it("takes PNG, JPG and WebP up to 15 MB", () => {
    expect(photoProblem({ type: "image/jpeg", size: 5_000_000 })).toBeNull();
    expect(photoProblem({ type: "image/png", size: MAX_PICKED_PHOTO_BYTES })).toBeNull();
    expect(photoProblem({ type: "image/heic", size: 10 })).toMatch(/PNG, JPG or WebP/);
    expect(photoProblem({ type: "image/svg+xml", size: 10 })).toMatch(/PNG, JPG or WebP/);
    expect(photoProblem({ type: "image/jpeg", size: MAX_PICKED_PHOTO_BYTES + 1 })).toMatch(/15 MB/);
  });

  it("stores a photo in the person's own folder", () => {
    expect(photoPathFor(ME, 7)).toBe(`${ME}/avatar-7.jpg`);
    expect(isPhotoPathFor(ME, photoPathFor(ME, 7))).toBe(true);
    expect(isPhotoPathFor(ME, photoPathFor(YOU, 7))).toBe(false);
    expect(isPhotoPathFor(ME, `${ME}/../${YOU}/avatar-1.jpg`)).toBe(false);
    expect(isPhotoPathFor(ME, `${ME}/avatar-1.png`)).toBe(false);
  });

  it("reads uploaded photos and application photos from their own buckets", () => {
    expect(avatarBucketFor(photoPathFor(ME, 1))).toBe("profile-photos");
    expect(avatarBucketFor("jamie_example_com/1730000000000.jpg")).toBe("applicant-photos");
  });
});
