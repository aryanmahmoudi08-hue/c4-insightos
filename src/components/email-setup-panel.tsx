/**
 * Email (Resend) setup: whether the server keys are in, the webhook to add in
 * Resend, and the workspace's sending domain with the DNS records to add and
 * Resend's verdict on each.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Copy, Loader2, Mail, RefreshCw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  addEmailDomainFn,
  checkEmailDomainFn,
  getEmailSetupFn,
  removeEmailDomainFn,
  testEmailConnectionFn,
  updateEmailSenderFn,
} from "@/lib/comms/email-admin.functions";

const STATUS: Record<string, string> = {
  not_started: "Waiting for DNS",
  pending: "Checking DNS",
  verified: "Verified",
  partially_verified: "Partly verified",
  partially_failed: "Some records not found",
  failed: "DNS not found",
  temporary_failure: "DNS records missing again",
};

function copy(value: string) {
  navigator.clipboard.writeText(value);
  toast.success("Copied");
}

function Copyable({ value, label }: { value: string; label: string }) {
  return (
    <button
      type="button"
      onClick={() => copy(value)}
      aria-label={`Copy ${label}`}
      className="group flex min-w-0 max-w-full items-center gap-1 text-left"
    >
      <code className="min-w-0 truncate rounded bg-muted/50 px-1.5 py-0.5 text-2xs">{value}</code>
      <Copy className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />
    </button>
  );
}

export function EmailSetupPanel({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const qc = useQueryClient();
  const getSetup = useServerFn(getEmailSetupFn);
  const test = useServerFn(testEmailConnectionFn);
  const add = useServerFn(addEmailDomainFn);
  const check = useServerFn(checkEmailDomainFn);
  const update = useServerFn(updateEmailSenderFn);
  const remove = useServerFn(removeEmailDomainFn);
  const [form, setForm] = useState({ domain: "", localPart: "team", fromName: "" });
  const [editing, setEditing] = useState<{ localPart: string; fromName: string } | null>(null);
  const [result, setResult] = useState<{ ok: boolean; detail: string } | null>(null);

  const key = ["email-setup", orgId];
  const { data: setup, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => getSetup({ data: { orgId } }),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ["server-features"] });
  };
  const fail = (e: Error) => toast.error(e.message);

  const runTest = useMutation({
    mutationFn: () => test({ data: { orgId } }),
    onSuccess: setResult,
    onError: (e: Error) => setResult({ ok: false, detail: e.message }),
  });
  const addDomain = useMutation({
    mutationFn: () => add({ data: { orgId, ...form } }),
    onSuccess: () => {
      toast.success("Domain added. Now add its DNS records.");
      refresh();
    },
    onError: fail,
  });
  const checkDomain = useMutation({
    mutationFn: () => check({ data: { orgId } }),
    onSuccess: (d) => {
      toast[d.verified ? "success" : "message"](
        d.verified ? "Verified. Email is on." : `Resend says: ${STATUS[d.status] ?? d.status}`,
      );
      refresh();
    },
    onError: fail,
  });
  const saveSender = useMutation({
    mutationFn: () => update({ data: { orgId, ...editing! } }),
    onSuccess: () => {
      setEditing(null);
      toast.success("Saved");
      refresh();
    },
    onError: fail,
  });
  const removeDomain = useMutation({
    mutationFn: () => remove({ data: { orgId } }),
    onSuccess: () => {
      toast.success("Removed. Email from this workspace is off.");
      refresh();
    },
    onError: fail,
  });

  if (isLoading || !setup)
    return (
      <div className="rounded-xl border border-border p-6 text-center text-xs text-muted-foreground">
        <Loader2 className="mx-auto h-4 w-4 animate-spin" />
      </div>
    );

  const d = setup.domain;
  const ready = !setup.missingEnv.length && !!d?.verified;

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-semibold">
            <Mail className="h-4 w-4" /> Resend — email
          </div>
          <div className="mt-0.5 max-w-prose text-xs text-muted-foreground">
            Reps email leads from the Inbox, replies land back in the lead's thread, and mentee
            payment and renewal reminders send on their date. Bounces and unsubscribes stop further
            email automatically. Marketing email stays in Kit.
          </div>
        </div>
        <span
          className={cn(
            "whitespace-nowrap rounded px-1.5 py-0.5 text-3xs uppercase",
            ready ? "bg-[color:var(--color-success)]/15" : "bg-muted text-muted-foreground",
          )}
        >
          {ready ? "Set up" : "Not set up"}
        </span>
      </div>

      {setup.missingEnv.length > 0 && (
        <div className="rounded-md bg-muted/40 p-3 text-xs">
          <div className="font-medium">Server settings still missing</div>
          <div className="mt-1 text-muted-foreground">
            Add these in Vercel → Project → Settings → Environment Variables, then redeploy:{" "}
            {setup.missingEnv.map((m) => (
              <code key={m} className="mr-1">
                {m}
              </code>
            ))}
          </div>
        </div>
      )}

      {setup.webhookUrl && isAdmin && (
        <div className="space-y-1 text-xs">
          <div className="text-2xs text-muted-foreground">
            Resend → Webhooks → Add endpoint, with every email event ({setup.webhookEvents.length}
            ). Its signing secret goes in <code>RESEND_WEBHOOK_SECRET</code>.
          </div>
          <Copyable value={setup.webhookUrl} label="webhook URL" />
        </div>
      )}

      <div className="space-y-2">
        <div className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
          Sending domain
        </div>
        {!d ? (
          isAdmin ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Use a subdomain of your own domain, like <code>mail.yourbrand.com</code>, so the
                records for replies don't touch your main inbox.
              </p>
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr]">
                <Input
                  placeholder="team"
                  aria-label="Address before the @"
                  value={form.localPart}
                  onChange={(e) => setForm((f) => ({ ...f, localPart: e.target.value }))}
                />
                <span className="self-center text-center text-sm text-muted-foreground">@</span>
                <Input
                  placeholder="mail.yourbrand.com"
                  aria-label="Domain"
                  value={form.domain}
                  onChange={(e) => setForm((f) => ({ ...f, domain: e.target.value }))}
                />
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="From name, e.g. Ascend Capital"
                  aria-label="From name"
                  value={form.fromName}
                  onChange={(e) => setForm((f) => ({ ...f, fromName: e.target.value }))}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !form.domain.trim() ||
                    !form.localPart.trim() ||
                    !form.fromName.trim() ||
                    addDomain.isPending ||
                    setup.missingEnv.length > 0
                  }
                  onClick={() => addDomain.mutate()}
                >
                  {addDomain.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Add domain
                </Button>
              </div>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">No sending domain yet.</div>
          )
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{d.fromName}</span>
              <span className="text-muted-foreground">&lt;{d.fromAddress}&gt;</span>
              <span
                className={cn(
                  "rounded px-1.5 py-0.5 text-3xs uppercase",
                  d.verified
                    ? "bg-[color:var(--color-success)]/15"
                    : "bg-[color:var(--color-warning)]/15",
                )}
              >
                {STATUS[d.status] ?? d.status}
              </span>
              {isAdmin && !editing && (
                <button
                  type="button"
                  className="text-2xs text-muted-foreground underline-offset-2 hover:underline"
                  onClick={() =>
                    setEditing({
                      localPart: d.fromAddress.split("@")[0],
                      fromName: d.fromName ?? "",
                    })
                  }
                >
                  Edit sender
                </button>
              )}
            </div>

            {editing && (
              <div className="flex flex-wrap gap-2">
                <Input
                  className="w-32"
                  aria-label="Address before the @"
                  value={editing.localPart}
                  onChange={(e) => setEditing({ ...editing, localPart: e.target.value })}
                />
                <span className="self-center text-sm text-muted-foreground">@{d.domain}</span>
                <Input
                  className="min-w-40 flex-1"
                  aria-label="From name"
                  value={editing.fromName}
                  onChange={(e) => setEditing({ ...editing, fromName: e.target.value })}
                />
                <Button
                  size="sm"
                  onClick={() => saveSender.mutate()}
                  disabled={saveSender.isPending}
                >
                  Save
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </div>
            )}

            {!d.verified && (
              <p className="text-xs text-muted-foreground">
                Add these records where {d.domain.split(".").slice(-2).join(".")}'s DNS is managed
                (GoDaddy, Cloudflare, Namecheap…), then check. DNS can take a few minutes to an
                hour.
              </p>
            )}
            {d.records.length > 0 && (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-2xs">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">For</th>
                      <th className="px-2 py-1.5 font-medium">Type</th>
                      <th className="px-2 py-1.5 font-medium">Name</th>
                      <th className="px-2 py-1.5 font-medium">Value</th>
                      <th className="px-2 py-1.5 font-medium">Priority</th>
                      <th className="px-2 py-1.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.records.map((r, i) => (
                      <tr key={i} className="border-t border-border align-top">
                        <td className="px-2 py-1.5">{r.purpose}</td>
                        <td className="px-2 py-1.5">{r.type}</td>
                        <td className="max-w-[10rem] px-2 py-1.5">
                          <Copyable value={r.name} label={`${r.purpose} name`} />
                        </td>
                        <td className="max-w-[16rem] px-2 py-1.5">
                          <Copyable value={r.value} label={`${r.purpose} value`} />
                        </td>
                        <td className="px-2 py-1.5 tabular-nums">{r.priority ?? ""}</td>
                        <td
                          className={cn(
                            "whitespace-nowrap px-2 py-1.5",
                            r.status === "verified"
                              ? "text-[color:var(--color-success)]"
                              : r.status === "failed"
                                ? "text-destructive"
                                : "text-muted-foreground",
                          )}
                        >
                          {r.status === "verified"
                            ? "Found"
                            : r.status === "failed"
                              ? "Not found"
                              : r.status
                                ? "Waiting"
                                : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                {!d.verified && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => checkDomain.mutate()}
                    disabled={checkDomain.isPending}
                  >
                    {checkDomain.isPending ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    Check DNS
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  disabled={removeDomain.isPending}
                  onClick={() => {
                    if (
                      confirm(
                        `Stop sending email from ${d.domain}? It stays in your Resend account.`,
                      )
                    )
                      removeDomain.mutate();
                  }}
                >
                  Remove
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {isAdmin && (
        <div className="space-y-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={runTest.isPending}
            onClick={() => runTest.mutate()}
          >
            {runTest.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Test connection
          </Button>
          {result && (
            <div
              className={cn(
                "flex items-start gap-2 text-xs",
                result.ok ? "text-[color:var(--color-success)]" : "text-destructive",
              )}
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
}
