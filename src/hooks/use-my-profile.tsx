import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { avatarBucketFor } from "@/lib/profile-photo";

/** Re-signed well inside the URL's lifetime so an open tab never breaks. */
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 8;

export const MY_PROFILE_KEY = "my-profile";

/** The signed-in person's name and (signed) photo. */
export function useMyProfile() {
  const { user, devBypass } = useAuth();
  return useQuery({
    queryKey: [MY_PROFILE_KEY, user?.id, devBypass],
    enabled: !!user,
    staleTime: (SIGNED_URL_TTL_SECONDS / 2) * 1000,
    queryFn: async (): Promise<{ displayName: string; photoUrl: string | null }> => {
      const fallback = user!.email?.split("@")[0] ?? "Account";
      if (devBypass) return { displayName: "Dev User", photoUrl: null };
      const { data, error } = await supabase
        .from("profiles")
        .select("display_name, avatar_url")
        .eq("id", user!.id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const path = data?.avatar_url ?? null;
      let photoUrl: string | null = null;
      if (path) {
        const { data: signed } = await supabase.storage
          .from(avatarBucketFor(path))
          .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
        photoUrl = signed?.signedUrl ?? null; // initials if it can't be signed
      }
      return { displayName: data?.display_name || fallback, photoUrl };
    },
  });
}
