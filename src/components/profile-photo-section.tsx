import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ImageUp, Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { MY_PROFILE_KEY, useMyProfile } from "@/hooks/use-my-profile";
import { setMyProfilePhotoFn } from "@/lib/profile.functions";
import {
  PHOTO_EDGE_PX,
  photoPathFor,
  photoProblem,
  PICKABLE_PHOTO_TYPES,
  PROFILE_PHOTO_BUCKET,
} from "@/lib/profile-photo";
import { shrinkToSquareJpeg } from "@/lib/shrink-image";
import { AvatarInitials } from "@/components/ui/avatar-initials";
import { Button } from "@/components/ui/button";

/** Settings → Your profile: the signed-in person's own picture. */
export function ProfilePhotoSection() {
  const { user, devBypass } = useAuth();
  const { data: me } = useMyProfile();
  const save = useServerFn(setMyProfilePhotoFn);
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function refresh(message: string) {
    await Promise.all([
      qc.invalidateQueries({ queryKey: [MY_PROFILE_KEY] }),
      qc.invalidateQueries({ queryKey: ["org-avatars"] }),
    ]);
    toast.success(message);
  }

  async function upload(file: File) {
    const bad = photoProblem(file);
    setProblem(bad);
    if (bad || !user) return;
    if (devBypass) {
      toast.info("Preview only: uploading needs a real sign-in.");
      return;
    }
    setBusy(true);
    try {
      const small = await shrinkToSquareJpeg(file, PHOTO_EDGE_PX);
      const path = photoPathFor(user.id);
      const { error } = await supabase.storage
        .from(PROFILE_PHOTO_BUCKET)
        .upload(path, small, { contentType: "image/jpeg" });
      if (error) throw new Error(`Upload failed: ${error.message}`);
      await save({ data: { path } });
      await refresh("Profile picture updated");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Upload failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (devBypass) {
      toast.info("Preview only: removing needs a real sign-in.");
      return;
    }
    setBusy(true);
    try {
      await save({ data: { path: null } });
      await refresh("Profile picture removed");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Couldn't remove it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const name = me?.displayName ?? user?.email ?? "You";
  return (
    <div className="flex flex-wrap items-center gap-4">
      <AvatarInitials name={name} photoUrl={me?.photoUrl} size="lg" className="h-16 w-16" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="truncate text-sm font-medium">{name}</div>
        <p className="text-2xs text-muted-foreground">
          Shown to everyone in your workspaces: the sidebar, Team and the leaderboard. Any PNG, JPG
          or WebP; it's cropped to a square.
        </p>
        {problem && <p className="text-xs text-destructive">{problem}</p>}
      </div>
      <input
        ref={input}
        type="file"
        accept={PICKABLE_PHOTO_TYPES.join(",")}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void upload(file);
        }}
      />
      <div className="flex gap-2">
        {me?.photoUrl && (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove
          </Button>
        )}
        <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <ImageUp className="mr-1.5 h-3.5 w-3.5" />
          )}
          {me?.photoUrl ? "Change picture" : "Upload picture"}
        </Button>
      </div>
    </div>
  );
}
