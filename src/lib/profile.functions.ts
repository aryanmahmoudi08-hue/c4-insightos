import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Set or clear the caller's own profile picture. */
export const setMyProfilePhotoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ path: z.string().max(200).nullable() }).parse(d))
  .handler(async ({ data, context }) => {
    const { setMyProfilePhoto } = await import("./profile.server");
    return setMyProfilePhoto(context.userId, data.path);
  });
