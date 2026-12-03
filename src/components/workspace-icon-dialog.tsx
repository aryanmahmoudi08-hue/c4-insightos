import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ImageUp, Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { setWorkspaceIconFn } from "@/lib/workspace.functions";
import { ICON_TYPES, iconPathFor, iconProblem, WORKSPACE_ICON_BUCKET } from "@/lib/workspace-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** A workspace's icon, or its first letter when it has none. */
export function WorkspaceIcon({
  name,
  iconUrl,
  className,
}: {
  name: string;
  iconUrl?: string | null;
  className?: string;
}) {
  if (iconUrl) {
    return (
      <img
        src={iconUrl}
        alt=""
        className={cn("h-5 w-5 shrink-0 rounded object-cover", className)}
      />
    );
  }
  return (
    <span
      className={cn(
        "grid h-5 w-5 shrink-0 place-items-center rounded bg-muted text-[11px] font-semibold",
        className,
      )}
    >
      {(name || "W").charAt(0).toUpperCase()}
    </span>
  );
}

export function WorkspaceIconDialog({
  open,
  onOpenChange,
  orgId,
  name,
  iconUrl,
  preview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  name: string;
  iconUrl: string | null;
  /** Dev bypass: no real session, so nothing can be saved. */
  preview?: boolean;
}) {
  const save = useServerFn(setWorkspaceIconFn);
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function done(message: string) {
    await qc.invalidateQueries({ queryKey: ["my-workspaces"] });
    toast.success(message);
    onOpenChange(false);
  }

  async function upload(file: File) {
    const bad = iconProblem(file);
    setProblem(bad);
    if (bad) return;
    if (preview) {
      toast.info("Preview only: uploading needs a real sign-in.");
      return;
    }
    setBusy(true);
    try {
      const path = iconPathFor(orgId, file.type);
      const { error } = await supabase.storage
        .from(WORKSPACE_ICON_BUCKET)
        .upload(path, file, { contentType: file.type });
      if (error) throw new Error(`Upload failed: ${error.message}`);
      await save({ data: { path } });
      await done("Icon updated");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Upload failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (preview) {
      toast.info("Preview only: removing needs a real sign-in.");
      return;
    }
    setBusy(true);
    try {
      await save({ data: { path: null } });
      await done("Icon removed");
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Couldn't remove it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setProblem(null);
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Workspace icon</DialogTitle>
          <DialogDescription>
            Shown next to {name} in the sidebar and the workspace switcher, for everyone in it.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-4">
          <WorkspaceIcon name={name} iconUrl={iconUrl} className="h-16 w-16 rounded-lg text-2xl" />
          <p className="text-xs text-muted-foreground">
            A square PNG, JPG or WebP works best. Up to 2 MB.
          </p>
        </div>
        {problem && <p className="text-sm text-destructive">{problem}</p>}
        <input
          ref={input}
          type="file"
          accept={ICON_TYPES.join(",")}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
        <div className="flex justify-end gap-2">
          {iconUrl && (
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
            {iconUrl ? "Replace icon" : "Upload icon"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
