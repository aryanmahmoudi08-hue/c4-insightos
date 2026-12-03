import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import {
  deleteClientWorkspaceFn,
  previewWorkspaceDeletionFn,
} from "@/lib/client-workspaces.functions";
import { nameMatches } from "@/lib/client-workspaces";
import { getActiveWorkspaceId, setActiveWorkspaceId } from "@/lib/active-workspace";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * Deleting a client workspace for good. Shows what goes with it, and the
 * delete button only works once the workspace's name is typed.
 */
export function DeleteWorkspaceDialog({
  workspace,
  onClose,
  onDeleted,
  preview,
}: {
  workspace: { orgId: string; orgName: string } | null;
  onClose: () => void;
  onDeleted: () => void;
  /** Dev bypass: nothing real to delete. */
  preview?: boolean;
}) {
  const [typed, setTyped] = useState("");
  const getPreview = useServerFn(previewWorkspaceDeletionFn);
  const del = useServerFn(deleteClientWorkspaceFn);
  // Keep showing the last workspace while the dialog animates closed.
  const last = useRef(workspace);
  if (workspace) last.current = workspace;
  const shown = workspace ?? last.current;
  const orgId = shown?.orgId ?? "";

  const what = useQuery({
    queryKey: ["workspace-deletion-preview", orgId, preview],
    enabled: !!workspace,
    staleTime: 0,
    queryFn: () =>
      preview
        ? Promise.resolve({
            orgId,
            name: shown!.orgName,
            members: 6,
            leads: 140,
            calls: 52,
            payments: 18,
          })
        : getPreview({ data: { orgId } }),
  });

  const remove = useMutation({
    mutationFn: () =>
      preview ? Promise.resolve({ ok: true }) : del({ data: { orgId, confirmName: typed } }),
    onSuccess: () => {
      toast.success(
        preview ? "Preview only: nothing was deleted." : `${shown!.orgName} was deleted.`,
      );
      // Don't leave the browser pointed at a workspace that's gone.
      if (getActiveWorkspaceId() === orgId) setActiveWorkspaceId(null);
      setTyped("");
      onDeleted();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const name = what.data?.name ?? shown?.orgName ?? "";
  const ready = !!what.data && nameMatches(typed, name);

  return (
    <Dialog
      open={!!workspace}
      onOpenChange={(o) => {
        if (!o && !remove.isPending) {
          setTyped("");
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {name}?</DialogTitle>
          <DialogDescription>
            This deletes the workspace and everything in it, for everyone in it. It can't be undone.
          </DialogDescription>
        </DialogHeader>

        {what.isLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking what's in it…
          </div>
        ) : what.error ? (
          <p className="text-sm text-destructive">{(what.error as Error).message}</p>
        ) : what.data ? (
          <ul className="grid grid-cols-2 gap-2 text-sm">
            {[
              plural(what.data.members, "member"),
              plural(what.data.leads, "lead"),
              plural(what.data.calls, "call"),
              plural(what.data.payments, "payment"),
            ].map((line) => (
              <li key={line} className="rounded-md border border-border px-3 py-2 tabular-nums">
                {line}
              </li>
            ))}
          </ul>
        ) : null}
        {what.data && what.data.members > 1 && (
          <p className="text-xs text-muted-foreground">
            People whose only workspace this is will see "Access Required" next time they sign in.
          </p>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="delete-ws-name">
            Type <span className="font-semibold text-foreground">{name}</span> to confirm
          </Label>
          <Input
            id="delete-ws-name"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            placeholder={name}
            className="border-border bg-background"
            disabled={!what.data || remove.isPending}
          />
        </div>

        <DialogFooter>
          <Button
            variant="ghost"
            disabled={remove.isPending}
            onClick={() => {
              setTyped("");
              onClose();
            }}
          >
            Keep it
          </Button>
          <Button
            variant="destructive"
            disabled={!ready || remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            )}
            Delete workspace
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
