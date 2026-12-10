import { useState } from "react";
import { ChannelPicker } from "@/components/content-dash/channel-picker";
import { CHANNEL_IDS } from "@/lib/content-dash/channels";
import type { PlatformId } from "@/lib/content-dash/types";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Building2, Plus } from "lucide-react";
import { useAuth, useCurrentOrg } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listMyWorkspacesFn } from "@/lib/workspace.functions";
import { setActiveWorkspaceId } from "@/lib/active-workspace";
import {
  cancelWorkspaceInviteFn,
  createClientWorkspaceFn,
  listClientWorkspacesFn,
} from "@/lib/client-workspaces.functions";
import type { ClientWorkspaceRow } from "@/lib/client-workspaces";
import { DeleteWorkspaceDialog } from "@/components/delete-workspace-dialog";
import { cn } from "@/lib/utils";

/** Preview rows: shaped like the real list, clearly not anyone's clients. */
function previewRows(): ClientWorkspaceRow[] {
  const day = (n: number) => new Date(Date.now() - n * 86400e3).toISOString();
  return [
    {
      inviteId: "preview-1",
      orgId: "preview-org-1",
      orgName: "Northside Coaching",
      email: "founder@northside.example",
      state: "joined",
      createdAt: day(12),
      claimedAt: day(11),
      members: 6,
    },
    {
      inviteId: "preview-2",
      orgId: "preview-org-2",
      orgName: "Peak Offers",
      email: "ops@peakoffers.example",
      state: "waiting",
      createdAt: day(1),
      claimedAt: null,
      members: 0,
    },
  ];
}

const STATE_LABEL = {
  waiting: "Waiting to sign in",
  joined: "Owner joined",
  cancelled: "Cancelled",
};
const STATE_TONE = {
  waiting: "bg-amber-500/10 text-amber-500",
  joined: "bg-emerald-500/10 text-emerald-500",
  cancelled: "bg-muted text-muted-foreground",
};

/**
 * New client workspaces: Ascend's owners and admins create one and name its
 * owner's email. That person signs in with the same email (Google or
 * password) and lands as the workspace's owner. Renders nothing for anyone
 * else — the server decides who that is.
 */
export function ClientWorkspacesPanel() {
  const { devBypass } = useAuth();
  const { data: currentOrg } = useCurrentOrg();
  const qc = useQueryClient();
  const list = useServerFn(listClientWorkspacesFn);
  const create = useServerFn(createClientWorkspaceFn);
  const cancel = useServerFn(cancelWorkspaceInviteFn);
  const listMine = useServerFn(listMyWorkspacesFn);
  // Workspaces this operator can open (they're an owner of the ones they set up).
  const mine = useQuery({
    queryKey: ["my-workspaces-ids", devBypass],
    enabled: !devBypass,
    queryFn: async () => new Set((await listMine()).map((w) => w.orgId)),
  });
  const open = (orgId: string) => {
    setActiveWorkspaceId(orgId);
    window.location.assign("/home");
  };
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [channels, setChannels] = useState<PlatformId[]>([...CHANNEL_IDS]);
  const [reinvite, setReinvite] = useState<ClientWorkspaceRow | null>(null);
  const [deleting, setDeleting] = useState<ClientWorkspaceRow | null>(null);

  const q = useQuery({
    queryKey: ["client-workspaces", devBypass],
    queryFn: () =>
      devBypass ? Promise.resolve({ isOperator: true, rows: previewRows() }) : list(),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["client-workspaces"] });

  const add = useMutation({
    mutationFn: () =>
      devBypass
        ? Promise.resolve({ existingUser: false })
        : create({
            data: reinvite
              ? { orgId: reinvite.orgId, adminEmail: email }
              : { name, adminEmail: email, channels },
          }),
    onSuccess: (r) => {
      toast.success(
        devBypass
          ? "Preview only: nothing was created."
          : `Done. When ${email.trim()} signs in${r.existingUser ? " again" : ""}, they'll be the workspace owner.`,
      );
      setName("");
      setEmail("");
      setChannels([...CHANNEL_IDS]);
      setReinvite(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const drop = useMutation({
    mutationFn: (inviteId: string) =>
      devBypass ? Promise.resolve({ ok: true }) : cancel({ data: { inviteId } }),
    onSuccess: () => {
      toast.success(devBypass ? "Preview only: nothing was changed." : "Invite cancelled.");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!q.data?.isOperator) return null;
  const rows = q.data.rows;
  // A workspace whose only invite was cancelled can be re-invited.
  // Offered once, on its newest invite (rows come newest first).
  const reinviteRow = new Set<string>();
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.orgId)) continue;
    seen.add(r.orgId);
    if (r.state === "cancelled") reinviteRow.add(r.inviteId);
  }

  // Open and Delete appear once per workspace, on its newest invite row.
  const newestRow = new Set<string>();
  const seenOrg = new Set<string>();
  for (const r of rows) {
    if (seenOrg.has(r.orgId)) continue;
    seenOrg.add(r.orgId);
    newestRow.add(r.inviteId);
  }
  const canOpen = (r: ClientWorkspaceRow) =>
    newestRow.has(r.inviteId) && (devBypass || !!mine.data?.has(r.orgId));

  return (
    <section className="metric-card overflow-hidden" aria-label="Client workspaces">
      <div className="border-b border-border px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Building2 className="h-4 w-4 text-muted-foreground" /> Client workspaces
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Set up a workspace for a new client and name its owner. When they sign in with that exact
          email (Google or password), they become its owner: they approve their own team and
          payments. You're an owner too: open it here, or switch from the workspace menu in the
          sidebar. Only Ascend's owners and admins see this.
        </p>
      </div>

      <form
        className="grid gap-3 border-b border-border px-4 py-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        {reinvite ? (
          <div className="space-y-1.5">
            <Label>Workspace</Label>
            <div className="flex h-9 items-center justify-between rounded-md border border-border px-3 text-sm">
              <span className="truncate">{reinvite.orgName}</span>
              <button
                type="button"
                className="text-2xs text-muted-foreground hover:text-foreground"
                onClick={() => setReinvite(null)}
              >
                New workspace instead
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="cw-name">Workspace name</Label>
            <Input
              id="cw-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="The client's business name"
              maxLength={80}
              required
            />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="cw-email">Owner's email</Label>
          <Input
            id="cw-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="The email they'll sign in with"
            required
          />
        </div>
        <Button type="submit" disabled={add.isPending}>
          <Plus className="h-4 w-4" />
          {reinvite ? "Invite owner" : "Create workspace"}
        </Button>
        {!reinvite && (
          <div className="space-y-1.5 sm:col-span-3">
            <Label>Social &amp; ad channels this client uses</Label>
            <ChannelPicker value={channels} onChange={setChannels} disabled={add.isPending} />
            <p className="text-2xs text-muted-foreground">
              Only these show on their Content Command Center. They can change it later on
              Integrations.
            </p>
          </div>
        )}
      </form>

      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-muted-foreground">
          No client workspaces yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-2xs uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2 font-medium">Workspace</th>
                <th className="px-4 py-2 font-medium">Owner's email</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 text-right font-medium">Members</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.inviteId} className="border-b border-border/60 last:border-0">
                  <td className="px-4 py-2.5 font-medium">{r.orgName}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">{r.email}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={cn(
                        "rounded px-1.5 py-0.5 text-3xs uppercase",
                        STATE_TONE[r.state],
                      )}
                    >
                      {STATE_LABEL[r.state]}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.members}</td>
                  <td className="space-x-1 whitespace-nowrap px-4 py-2.5 text-right">
                    {canOpen(r) && (
                      <Button size="sm" variant="outline" onClick={() => open(r.orgId)}>
                        Open
                      </Button>
                    )}
                    {r.state === "waiting" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={drop.isPending}
                        onClick={() => drop.mutate(r.inviteId)}
                      >
                        Cancel invite
                      </Button>
                    )}
                    {reinviteRow.has(r.inviteId) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setReinvite(r);
                          setEmail("");
                        }}
                      >
                        Invite someone else
                      </Button>
                    )}
                    {canOpen(r) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => setDeleting(r)}
                      >
                        Delete
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DeleteWorkspaceDialog
        workspace={deleting}
        preview={devBypass}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          // Deleted the one on screen: start over in a workspace that exists.
          if (deleting?.orgId === currentOrg?.org_id) {
            window.location.assign("/home");
            return;
          }
          setDeleting(null);
          refresh();
          qc.invalidateQueries({ queryKey: ["my-workspaces"] });
          qc.invalidateQueries({ queryKey: ["my-workspaces-ids"] });
        }}
      />
    </section>
  );
}
