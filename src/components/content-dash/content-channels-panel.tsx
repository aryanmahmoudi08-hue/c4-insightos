/**
 * Integrations → Content channels: the workspace's Windsor.ai key (one key
 * covers Instagram, TikTok, YouTube, LinkedIn and Meta Ads) and which of
 * those channels the Content Command Center shows.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { BarChart3, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  connectWindsorFn,
  disconnectWindsorFn,
  getContentDashSetupFn,
  setContentChannelsFn,
} from "@/lib/content-dash.functions";
import { CHANNELS } from "@/lib/content-dash/channels";
import type { PlatformId } from "@/lib/content-dash/types";
import { ChannelPicker } from "./channel-picker";

/** Windsor's data-source ids for each channel (what /all reports as `datasource`). */
const WINDSOR_SOURCES: Record<PlatformId, string[]> = {
  instagram: ["instagram"],
  tiktok: ["tiktok_organic", "tiktok"],
  youtube: ["youtube"],
  linkedin: ["linkedin_organic", "linkedin"],
  meta: ["facebook", "facebook_ads"],
};

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

export function ContentChannelsPanel({ orgId }: { orgId: string }) {
  const qc = useQueryClient();
  const getSetup = useServerFn(getContentDashSetupFn);
  const connect = useServerFn(connectWindsorFn);
  const disconnect = useServerFn(disconnectWindsorFn);
  const saveChannels = useServerFn(setContentChannelsFn);
  const [apiKey, setApiKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [picked, setPicked] = useState<PlatformId[]>([]);

  const key = ["content-dash-setup", orgId];
  const { data: setup, isLoading, error } = useQuery({ queryKey: key, queryFn: () => getSetup() });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ["content-dash-channel"] });
  };
  useEffect(() => {
    if (setup) setPicked(setup.enabledChannels ?? setup.shownChannels);
  }, [setup]);

  const doConnect = useMutation({
    mutationFn: () => connect({ data: { apiKey } }),
    onSuccess: () => {
      setApiKey("");
      setReplacing(false);
      toast.success("Windsor.ai connected");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const doDisconnect = useMutation({
    mutationFn: () => disconnect(),
    onSuccess: () => {
      toast.success("Windsor.ai disconnected. The key was deleted from Ascend OS.");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const doSave = useMutation({
    mutationFn: () => saveChannels({ data: { channels: picked } }),
    onSuccess: () => {
      toast.success("Channels saved");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (error)
    return (
      <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive">
        {error instanceof Error ? error.message : String(error)}
      </div>
    );
  if (isLoading || !setup)
    return (
      <div className="rounded-xl border border-border p-6 text-center text-xs text-muted-foreground">
        <Loader2 className="mx-auto h-4 w-4 animate-spin" />
      </div>
    );

  const showForm = setup.canManage && (!setup.windsorConnected || replacing);
  const seen = new Set(setup.windsorSources);
  const dirty =
    !sameSet(picked, setup.enabledChannels ?? setup.shownChannels) ||
    setup.enabledChannels === null;

  return (
    <div className="space-y-5 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold">
            <BarChart3 className="h-4 w-4" /> Windsor.ai: social and ad numbers
          </div>
          <div className="mt-0.5 max-w-prose text-xs text-muted-foreground">
            One Windsor.ai API key brings Instagram, TikTok, YouTube, LinkedIn and Meta Ads numbers
            into the Content Command Center. Connect each platform inside Windsor first
            (onboard.windsor.ai), then paste the key from Windsor&apos;s settings here. The key
            stays on the server.
          </div>
        </div>
        <span
          className={cn(
            "whitespace-nowrap rounded px-1.5 py-0.5 text-3xs uppercase",
            setup.windsorConnected
              ? "bg-[color:var(--color-success)]/15"
              : "bg-muted text-muted-foreground",
          )}
        >
          {setup.windsorConnected ? "Connected" : "Not connected"}
        </span>
      </div>

      {setup.windsorConnected && (
        <dl className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
          <div>
            <dt className="text-2xs text-muted-foreground">Connected</dt>
            <dd className="font-medium">
              {setup.connectedAt ? new Date(setup.connectedAt).toLocaleDateString() : "Yes"}
            </dd>
          </div>
          {setup.windsorSources.length > 0 && (
            <div>
              <dt className="text-2xs text-muted-foreground">
                Windsor had data for (last 7 days, at connect)
              </dt>
              <dd className="font-medium">{setup.windsorSources.join(", ")}</dd>
            </div>
          )}
        </dl>
      )}

      {showForm ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            doConnect.mutate();
          }}
        >
          <Input
            type="password"
            autoComplete="off"
            placeholder="Windsor.ai API key"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            className="h-8 max-w-sm text-xs"
          />
          <Button
            size="sm"
            type="submit"
            disabled={apiKey.trim().length < 10 || doConnect.isPending}
          >
            {doConnect.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            {setup.windsorConnected ? "Replace key" : "Connect"}
          </Button>
          {replacing && (
            <Button size="sm" variant="ghost" type="button" onClick={() => setReplacing(false)}>
              Cancel
            </Button>
          )}
        </form>
      ) : setup.canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setReplacing(true)}>
            Replace key
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => doDisconnect.mutate()}
            disabled={doDisconnect.isPending}
          >
            Disconnect
          </Button>
        </div>
      ) : (
        !setup.windsorConnected && (
          <p className="text-xs text-muted-foreground">An owner or admin can connect Windsor.ai.</p>
        )
      )}

      <div className="space-y-2 border-t border-border pt-4">
        <div>
          <div className="text-sm font-semibold">Channels this workspace uses</div>
          <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">
            Only these show on the Content Command Center; the rest aren&apos;t drawn at all.
            {setup.enabledChannels === null && " Nobody has picked yet, so every channel shows."}
          </p>
        </div>
        <ChannelPicker
          value={picked}
          onChange={setPicked}
          disabled={!setup.canManage || doSave.isPending}
        />
        {setup.windsorConnected && setup.windsorSources.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground">
            {CHANNELS.filter((c) => picked.includes(c.id)).map((c) => (
              <li key={c.id}>
                {c.name}:{" "}
                {WINDSOR_SOURCES[c.id].some((s) => seen.has(s))
                  ? "data in Windsor"
                  : `no data seen; connect ${c.windsorConnector} in Windsor`}
              </li>
            ))}
          </ul>
        )}
        {setup.canManage && (
          <Button size="sm" onClick={() => doSave.mutate()} disabled={!dirty || doSave.isPending}>
            {doSave.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Save channels
          </Button>
        )}
      </div>
    </div>
  );
}
