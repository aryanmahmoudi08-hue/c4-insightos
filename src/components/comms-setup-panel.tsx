/**
 * Calling (Twilio) and texting (Sendblue) setup: what's configured, a real
 * connection test for each, the URLs to paste into each provider, and the
 * workspace's phone lines.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Copy, Loader2, Phone, MessageSquare, Trash2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addCommsLineFn,
  getCommsSetupFn,
  removeCommsLineFn,
  testCommsConnectionFn,
} from "@/lib/comms/comms-admin.functions";

type Provider = "twilio" | "sendblue";

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <div className="text-2xs text-muted-foreground">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-muted/50 px-2 py-1 text-2xs">
          {value}
        </code>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2"
          aria-label={`Copy ${label}`}
          onClick={() => {
            navigator.clipboard.writeText(value);
            toast.success("Copied");
          }}
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function CommsSetupPanel({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const qc = useQueryClient();
  const getSetup = useServerFn(getCommsSetupFn);
  const test = useServerFn(testCommsConnectionFn);
  const add = useServerFn(addCommsLineFn);
  const remove = useServerFn(removeCommsLineFn);
  const [results, setResults] = useState<
    Partial<Record<Provider, { ok: boolean; detail: string }>>
  >({});
  const [numbers, setNumbers] = useState<Record<Provider, string>>({ twilio: "", sendblue: "" });

  const { data: setup, isLoading } = useQuery({
    queryKey: ["comms-setup", orgId],
    queryFn: () => getSetup({ data: { orgId } }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["comms-setup", orgId] });

  const runTest = useMutation({
    mutationFn: (provider: Provider) => test({ data: { orgId, provider } }),
    onSuccess: (r, provider) => setResults((x) => ({ ...x, [provider]: r })),
    onError: (e, provider) =>
      setResults((x) => ({
        ...x,
        [provider]: { ok: false, detail: String((e as Error).message) },
      })),
  });
  const addLine = useMutation({
    mutationFn: (provider: Provider) =>
      add({ data: { orgId, provider, number: numbers[provider] } }),
    onSuccess: (_r, provider) => {
      toast.success("Line connected");
      setNumbers((n) => ({ ...n, [provider]: "" }));
      refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const removeLine = useMutation({
    mutationFn: (lineId: string) => remove({ data: { orgId, lineId } }),
    onSuccess: () => {
      toast.success("Line removed");
      refresh();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  if (isLoading || !setup)
    return (
      <div className="rounded-xl border border-border p-6 text-center text-xs text-muted-foreground">
        <Loader2 className="mx-auto h-4 w-4 animate-spin" />
      </div>
    );

  const card = (provider: Provider) => {
    const isTw = provider === "twilio";
    const missing = isTw ? setup.twilio.missingEnv : setup.sendblue.missingEnv;
    const lines = setup.lines.filter((l) => l.provider === provider);
    const result = results[provider];
    const Icon = isTw ? Phone : MessageSquare;
    return (
      <div key={provider} className="space-y-4 rounded-xl border border-border bg-card p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-semibold">
              <Icon className="h-4 w-4" /> {isTw ? "Twilio — dialer" : "Sendblue — texting"}
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">
              {isTw
                ? "Reps call leads from the browser. Calls are recorded after a notice to the lead, and logged on the lead."
                : "Texts and iMessages to leads, replies into the CRM, STOP handled automatically, and paced blasts."}
            </div>
          </div>
          {!missing.length && lines.length > 0 ? (
            <span className="whitespace-nowrap rounded bg-[color:var(--color-success)]/15 px-1.5 py-0.5 text-3xs uppercase">
              Set up
            </span>
          ) : (
            <span className="whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-3xs uppercase text-muted-foreground">
              Not set up
            </span>
          )}
        </div>

        {missing.length > 0 && (
          <div className="rounded-md bg-muted/40 p-3 text-xs">
            <div className="font-medium">Server settings still missing</div>
            <div className="mt-1 text-muted-foreground">
              Add these in Vercel → Project → Settings → Environment Variables, then redeploy:{" "}
              {missing.map((m) => (
                <code key={m} className="mr-1">
                  {m}
                </code>
              ))}
            </div>
          </div>
        )}

        {isTw && setup.twilio.voiceUrl && (
          <CopyRow
            label="TwiML App → Voice Request URL (HTTP POST)"
            value={setup.twilio.voiceUrl}
          />
        )}
        {isTw && setup.twilio.inboundUrls && (
          <CopyRow
            label="Phone number → A message comes in (optional, for inbound texts)"
            value={setup.twilio.inboundUrls.sms}
          />
        )}
        {!isTw && setup.sendblue.receiveUrl && (
          <CopyRow
            label="Sendblue → Developer → Webhooks → Receive"
            value={setup.sendblue.receiveUrl}
          />
        )}

        <div className="space-y-2">
          <div className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
            {isTw ? "Caller ID number" : "Sendblue line"}
          </div>
          {lines.length === 0 && (
            <div className="text-xs text-muted-foreground">No number connected yet.</div>
          )}
          {lines.map((l) => (
            <div key={l.id} className="flex items-center gap-2 text-sm">
              <span className="tabular-nums">{l.display}</span>
              {l.is_default && (
                <span className="text-3xs uppercase text-muted-foreground">default</span>
              )}
              {isAdmin && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto h-7 px-2"
                  aria-label={`Remove ${l.display}`}
                  disabled={removeLine.isPending}
                  onClick={() => {
                    if (confirm(`Remove ${l.display}?`)) removeLine.mutate(l.id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          ))}
          {isAdmin && (
            <div className="flex gap-2">
              <Input
                inputMode="tel"
                placeholder={isTw ? "Your Twilio number" : "Your Sendblue line number"}
                value={numbers[provider]}
                onChange={(e) => setNumbers((n) => ({ ...n, [provider]: e.target.value }))}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!numbers[provider].trim() || addLine.isPending}
                onClick={() => addLine.mutate(provider)}
              >
                Add
              </Button>
            </div>
          )}
        </div>

        {isAdmin && (
          <div className="space-y-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={runTest.isPending}
              onClick={() => runTest.mutate(provider)}
            >
              {runTest.isPending && runTest.variables === provider && (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              )}
              Test connection
            </Button>
            {result && (
              <div
                className={
                  result.ok
                    ? "flex items-start gap-2 text-xs text-[color:var(--color-success)]"
                    : "flex items-start gap-2 text-xs text-destructive"
                }
              >
                {result.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                {result.detail}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
      {card("twilio")}
      {card("sendblue")}
    </div>
  );
}
