import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { avatarBucketFor, isPhotoPathFor, PROFILE_PHOTO_BUCKET } from "./profile-photo";

/** Long enough for a working day; readers refetch well inside it. */
const PHOTO_URL_TTL_SECONDS = 60 * 60 * 8;

/**
 * Sets (or with null, clears) the caller's own profile picture. The browser
 * uploads the file first (the bucket only lets a person write to their own
 * folder); this checks the path is in that folder and the file is really
 * there, saves it, and removes the uploaded photo it replaces.
 */
export async function setMyProfilePhoto(
  userId: string,
  path: string | null,
): Promise<{ photoUrl: string | null }> {
  const bucket = supabaseAdmin.storage.from(PROFILE_PHOTO_BUCKET);
  const folder = userId.toLowerCase();
  if (path !== null) {
    if (!isPhotoPathFor(userId, path)) throw new Error("That photo isn't yours.");
    const name = path.slice(folder.length + 1);
    const { data: found, error } = await bucket.list(folder, { search: name, limit: 10 });
    if (error) throw new Error(error.message);
    if (!(found ?? []).some((f) => f.name === name)) {
      throw new Error("The photo didn't finish uploading. Try again.");
    }
  }
  const { data: before, error: rErr } = await supabaseAdmin
    .from("profiles")
    .select("avatar_url")
    .eq("id", userId)
    .maybeSingle();
  if (rErr) throw new Error(rErr.message);
  if (!before) throw new Error("No profile for this account.");
  const { error: uErr } = await supabaseAdmin
    .from("profiles")
    .update({ avatar_url: path, updated_at: new Date().toISOString() })
    .eq("id", userId);
  if (uErr) throw new Error(uErr.message);
  // Best effort: only a photo they uploaded themselves is removed. A photo
  // from their access request stays with the request it belongs to.
  const previous = before.avatar_url;
  if (previous && previous !== path && isPhotoPathFor(userId, previous)) {
    await bucket.remove([previous]);
  }
  if (!path) return { photoUrl: null };
  const { data: signed } = await supabaseAdmin.storage
    .from(avatarBucketFor(path))
    .createSignedUrl(path, PHOTO_URL_TTL_SECONDS);
  return { photoUrl: signed?.signedUrl ?? null };
}
