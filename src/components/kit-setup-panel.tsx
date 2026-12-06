/**
 * Kit setup: paste a Kit v4 API key and Ascend OS adds its own signed webhook
 * in Kit, so form sign-ups, sequences, tags, unsubscribes, bounces and spam
 * reports show on the threads of people who are already leads. Kit stays the
 * marketing tool; nothing is sent to Kit.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { connectKitFn, disconnectKitFn, getKitSetupFn } from "@/lib/kit.functions";

const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : null;

export function KitSetupPanel({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const getSetup = useServerFn(getKitSetupFn);
  const connect = useServerFn(connectKitFn);
  const disconnect = useServerFn(disconnectKitFn);
  const [apiKey, setApiKey] = useState("");
  const [replacing, setReplacing] = useState(false);

  const key = ["kit-setup", orgId];
  const { data: setup, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => getSetup({ data: { orgId } }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const doConnect = useMutation({
    mutationFn: () => connect({ data: { orgId, apiKey } }),
    onSuccess: (r) => {
      setApiKey("");
      setReplacing(false);
      toast.success(`Connected to ${r.accountName}`);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const doDisconnect = useMutation({
    mutationFn: () => disconnect({ data: { orgId } }),
    onSuccess: (r) => {
      toast.success(
        r.removedInKit
          ? "Disconnected, and the webhook was removed from Kit."
          : "Disconnected. Kit wouldn't confirm removing the webhook; delete \"Ascend OS\" under Kit's webhooks if it's still there.",
      );
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading || !setup)
    return (
      <div className="rounded-xl border border-border p-6 text-center text-xs text-muted-foreground">
        <Loader2 className="mx-auto h-4 w-4 animate-spin" />
      </div>
    );

  const healthy = setup.connected && !setup.endpointProblem && setup.endpointStatus !== "disabled";
  const showForm = setup.canManage && (!setup.connected || replacing);

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold">
            <Send className="h-4 w-4" /> Kit — marketing email
          </div>
          <div className="mt-0.5 max-w-prose text-xs text-muted-foreground">
            Newsletters and sequences stay in Kit. Connect it and what a lead does there shows on
            their thread: joining a form, starting or finishing a sequence, getting a tag,
            unsubscribing, bouncing or reporting spam. Only people who are already leads (same
            email) are shown; Kit subscribers aren't turned into leads.
          </div>
        </div>
        <span
          className={cn(
            "whitespace-nowrap rounded px-1.5 py-0.5 text-3xs uppercase",
            healthy
              ? "bg-[color:var(--color-success)]/15"
              : setup.connected
                ? "bg-[color:var(--color-warning)]/15"
                : "bg-muted text-muted-foreground",
          )}
        >
          {healthy ? "Connected" : setup.connected ? "Needs attention" : "Not connected"}
        </span>
      </div>

      {setup.connected && (
        <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-2xs text-muted-foreground">Kit account</dt>
            <dd className="font-medium">{setup.accountName}</dd>
          </div>
          <div>
            <dt className="text-2xs text-muted-foreground">Webhook in Kit</dt>
            <dd className="font-medium">
              {setup.endpointProblem
                ? "Couldn't check"
                : setup.endpointStatus === "disabled"
                  ? "Turned off in Kit"
                  : setup.endpointStatus === "active"
                    ? "Active"
                    : (setup.endpointStatus ?? "Unknown")}
            </dd>
          </div>
          <div>
            <dt className="text-2xs text-muted-foreground">Last delivery from Kit</dt>
            <dd className="font-medium tabular-nums">{when(setup.lastDeliveryAt) ?? "None yet"}</dd>
          </div>
          <div>
            <dt className="text-2xs text-muted-foreground">On lead threads, last 30 days</dt>
            <dd className="font-medium tabular-nums">
              {setup.eventsLast30d} {setup.eventsLast30d === 1 ? "event" : "events"}
            </dd>
          </div>
        </dl>
      )}

      {setup.endpointProblem && (
        <div className="rounded-md bg-muted/40 p-3 text-xs">{setup.endpointProblem}</div>
      )}
      {setup.endpointStatus === "disabled" && (
        <div className="rounded-md bg-muted/40 p-3 text-xs">
          Kit has the "Ascend OS" webhook turned off, so nothing new arrives. Turn it back on in
          Kit, or reconnect here.
        </div>
      )}

      {showForm && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            In Kit, open Settings → Developer and create a v4 API key, then paste it here. Ascend OS
            checks the key and adds a webhook called "Ascend OS" in your Kit account. The key is
            stored server-side only.
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              doConnect.mutate();
            }}
          >
            <Input
              type="password"
              autoComplete="off"
              placeholder="Kit v4 API key"
              aria-label="Kit v4 API key"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <Button type="submit" disabled={apiKey.trim().length < 10 || doConnect.isPending}>
              {doConnect.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
              {setup.connected ? "Reconnect" : "Connect"}
            </Button>
            {replacing && (
              <Button type="button" variant="ghost" onClick={() => setReplacing(false)}>
                Cancel
              </Button>
            )}
          </form>
        </div>
      )}

      {!setup.connected && !setup.canManage && (
        <p className="text-xs text-muted-foreground">An owner or admin can connect Kit.</p>
      )}

      {setup.connected && setup.canManage && !replacing && (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setReplacing(true)}>
            Use a different key
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={doDisconnect.isPending}
            onClick={() => doDisconnect.mutate()}
          >
            Disconnect
          </Button>
        </div>
      )}
    </div>
  );
}
