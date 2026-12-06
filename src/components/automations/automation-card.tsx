/**
 * One automation on the Automations page: on/off, what it does, its steps
 * (editable by managers), and what it sent or skipped lately and why.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ChevronRight,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  FIELDS,
  fieldsIn,
  stepProblems,
  whenLabel,
  type Recipe,
  type Step,
} from "@/lib/automations";
import { preReplyIssues } from "@/lib/comms/sms-rules";
import { saveAutomationStepsFn, setAutomationEnabledFn } from "@/lib/automations.functions";

export type AutomationView = {
  recipe: Recipe;
  name: string;
  trigger: string;
  onTrigger: string;
  stops: string;
  hasCall: boolean;
  fields: readonly string[];
  turnOn: string;
  enabled: boolean;
  enabledAt: string | null;
  steps: Step[];
  defaultSteps: Step[];
  stats: { sent: number; skipped: number; failed: number; confirmed: number; active: number };
  recent: Array<{
    at: string;
    leadId: string;
    leadName: string;
    stepId: string;
    channel: string;
    outcome: string;
    reason: string | null;
  }>;
};

type Unit = "minutes" | "hours" | "days";
const UNIT_MIN: Record<Unit, number> = { minutes: 1, hours: 60, days: 1440 };
const splitMinutes = (m: number): { amount: number; unit: Unit } =>
  m % 1440 === 0
    ? { amount: m / 1440, unit: "days" }
    : m % 60 === 0
      ? { amount: m / 60, unit: "hours" }
      : { amount: m, unit: "minutes" };

const OUTCOME: Record<string, { label: string; cls: string }> = {
  sent: { label: "Sent", cls: "text-[color:var(--color-success)]" },
  skipped: { label: "Skipped", cls: "text-muted-foreground" },
  failed: { label: "Failed", cls: "text-destructive" },
  sending: { label: "Sending", cls: "text-muted-foreground" },
};

const newId = () => `s${Math.random().toString(36).slice(2, 9)}`;

function StepEditor({
  step,
  index,
  canEdit,
  a,
  onChange,
  onRemove,
}: {
  step: Step;
  index: number;
  canEdit: boolean;
  a: Pick<AutomationView, "onTrigger" | "hasCall" | "fields">;
  onChange: (s: Step) => void;
  onRemove: () => void;
}) {
  const when = step.when;
  const timed = when.kind !== "on_trigger" ? when : null;
  const timing = timed ? splitMinutes(timed.minutes) : { amount: 1, unit: "days" as Unit };
  const setMinutes = (minutes: number) =>
    timed && onChange({ ...step, when: { kind: timed.kind, minutes } });
  const linkIssue =
    step.channel === "sms" &&
    preReplyIssues(step.body.replace(/\{[^}]+\}/g, "x"), false).find((i) => i.code !== "too_long");
  const insert = (f: string) => onChange({ ...step, body: `${step.body}{${f}}` });
  return (
    <div className="space-y-2 rounded-lg border border-border bg-background/40 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
          Step {index + 1}
        </span>
        <Select
          value={step.channel}
          disabled={!canEdit}
          onValueChange={(v) =>
            onChange({
              ...step,
              channel: v as Step["channel"],
              subject: v === "email" ? (step.subject ?? "") : undefined,
            })
          }
        >
          <SelectTrigger className="h-8 w-28 text-xs" aria-label="Send by">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="sms">Text</SelectItem>
            <SelectItem value="email">Email</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={step.when.kind}
          disabled={!canEdit}
          onValueChange={(v) =>
            onChange({
              ...step,
              when:
                v === "on_trigger"
                  ? { kind: "on_trigger" }
                  : {
                      kind: v as "before_call" | "after_trigger",
                      minutes: timed?.minutes ?? (v === "before_call" ? 1440 : 60),
                    },
            })
          }
        >
          <SelectTrigger className="h-8 w-36 text-xs" aria-label="When">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="on_trigger">{a.onTrigger}</SelectItem>
            <SelectItem value="after_trigger">After that</SelectItem>
            {a.hasCall && <SelectItem value="before_call">Before the call</SelectItem>}
          </SelectContent>
        </Select>
        {timed && (
          <>
            <Input
              type="number"
              min={1}
              className="h-8 w-20 text-xs"
              aria-label={timed?.kind === "before_call" ? "How long before" : "How long after"}
              disabled={!canEdit}
              value={timing.amount}
              onChange={(e) =>
                setMinutes(
                  Math.max(0, Math.round(Number(e.target.value) || 0)) * UNIT_MIN[timing.unit],
                )
              }
            />
            <Select
              value={timing.unit}
              disabled={!canEdit}
              onValueChange={(u) => setMinutes(timing.amount * UNIT_MIN[u as Unit])}
            >
              <SelectTrigger className="h-8 w-28 text-xs" aria-label="Unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="minutes">minutes</SelectItem>
                <SelectItem value="hours">hours</SelectItem>
                <SelectItem value="days">days</SelectItem>
              </SelectContent>
            </Select>
          </>
        )}
        {canEdit && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-8 px-2 text-muted-foreground"
            aria-label={`Remove step ${index + 1}`}
            onClick={onRemove}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
      {step.channel === "email" && (
        <Input
          value={step.subject ?? ""}
          disabled={!canEdit}
          placeholder="Subject"
          aria-label="Subject"
          className="h-8 text-sm"
          onChange={(e) => onChange({ ...step, subject: e.target.value })}
        />
      )}
      <Textarea
        value={step.body}
        disabled={!canEdit}
        rows={step.channel === "email" ? 6 : 3}
        className="text-sm"
        aria-label={`Step ${index + 1} message`}
        onChange={(e) => onChange({ ...step, body: e.target.value })}
      />
      {canEdit && (
        <div className="flex flex-wrap gap-1">
          {a.fields.map((f) => (
            <button
              key={f}
              type="button"
              title={FIELDS[f as keyof typeof FIELDS]}
              onClick={() => insert(f)}
              className="rounded border border-border px-1.5 py-0.5 font-mono text-3xs text-muted-foreground hover:text-foreground"
            >
              {`{${f}}`}
            </button>
          ))}
        </div>
      )}
      {linkIssue && (
        <p className="flex items-start gap-1.5 text-2xs text-[color:var(--color-warning)]">
          <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
          Sendblue won't let a first text carry this (
          {linkIssue.message.replace(/\.$/, "").toLowerCase()}). It will be skipped for leads who
          have never texted back.
        </p>
      )}
    </div>
  );
}

export function AutomationCard({
  orgId,
  a,
  canEdit,
  channels,
  setup,
}: {
  orgId: string;
  a: AutomationView;
  canEdit: boolean;
  channels: { sms: boolean; email: boolean };
  setup: { bookingLink: boolean; timeZone: boolean };
}) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const save = useServerFn(saveAutomationStepsFn);
  const toggle = useServerFn(setAutomationEnabledFn);
  const [steps, setSteps] = useState<Step[]>(a.steps);
  useEffect(() => setSteps(a.steps), [a.steps]);
  const dirty = JSON.stringify(steps) !== JSON.stringify(a.steps);
  const problems = useMemo(() => stepProblems(steps, a.recipe), [steps, a.recipe]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["automations", orgId] });

  const doSave = useMutation({
    mutationFn: () => save({ data: { orgId, recipe: a.recipe, steps } }),
    onSuccess: () => {
      toast.success("Saved");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const doToggle = useMutation({
    mutationFn: (enabled: boolean) => toggle({ data: { orgId, recipe: a.recipe, enabled } }),
    onSuccess: (_r, enabled) => {
      toast.success(enabled ? `${a.name} is on` : `${a.name} is off`);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const usesSms = steps.some((s) => s.channel === "sms");
  const usesEmail = steps.some((s) => s.channel === "email");
  const used = new Set(steps.flatMap((s) => fieldsIn(`${s.subject ?? ""} ${s.body}`)));
  const needsBooking = used.has("booking_link") && !setup.bookingLink;
  const needsZone = (used.has("call_day") || used.has("call_time")) && !setup.timeZone;
  const stepName = (id: string) => {
    const i = a.steps.findIndex((s) => s.id === id);
    return i >= 0
      ? `${a.steps[i].channel === "sms" ? "Text" : "Email"} · ${whenLabel(a.steps[i].when, a.onTrigger)}`
      : "Removed step";
  };

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">{a.name}</h2>
            <span
              className={cn(
                "rounded px-1.5 py-0.5 text-3xs uppercase",
                a.enabled ? "bg-[color:var(--color-success)]/15" : "bg-muted text-muted-foreground",
              )}
            >
              {a.enabled ? "On" : "Off"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            When: {a.trigger.toLowerCase()}. {a.stops}
          </p>
          {a.enabled && a.enabledAt && (
            <p className="text-2xs text-muted-foreground">
              On since{" "}
              {new Date(a.enabledAt).toLocaleDateString([], {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </p>
          )}
        </div>
        {canEdit && (
          <label className="flex shrink-0 items-center gap-2 text-xs">
            <Switch
              checked={a.enabled}
              disabled={doToggle.isPending || (dirty && !a.enabled)}
              onCheckedChange={(on) => {
                const msg = on
                  ? `Turn on ${a.name}? ${a.turnOn}`
                  : `Turn off ${a.name}? Nothing more goes out until it's turned back on.`;
                if (confirm(msg)) doToggle.mutate(on);
              }}
              aria-label={`${a.name} on or off`}
            />
            {dirty && !a.enabled ? "Save first" : a.enabled ? "On" : "Off"}
          </label>
        )}
      </div>

      {(needsBooking || needsZone) && (
        <div className="flex items-start gap-2 rounded-md bg-[color:var(--color-warning)]/10 p-2.5 text-xs">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--color-warning)]" />
          <span>
            {needsBooking &&
              "No booking link is saved, so steps using {booking_link} will be skipped. "}
            {needsZone &&
              "No business time zone is set, so steps using the call's day or time will be skipped. "}
            <Link to="/settings" className="underline underline-offset-2">
              Add it in Settings
            </Link>
          </span>
        </div>
      )}

      {((usesSms && !channels.sms) || (usesEmail && !channels.email)) && (
        <div className="flex items-start gap-2 rounded-md bg-[color:var(--color-warning)]/10 p-2.5 text-xs">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[color:var(--color-warning)]" />
          <span>
            {usesSms && !channels.sms && "Texting isn't set up, so text steps will be skipped. "}
            {usesEmail && !channels.email && "Email isn't set up, so email steps will be skipped. "}
            <Link to="/integrations" className="underline underline-offset-2">
              Set up on Integrations
            </Link>
          </span>
        </div>
      )}

      {(a.enabled || a.recent.length > 0) && (
        <div
          className={cn("grid grid-cols-2 gap-2", a.hasCall ? "sm:grid-cols-5" : "sm:grid-cols-4")}
        >
          {(
            [
              ["Sent", a.stats.sent],
              ["Skipped", a.stats.skipped],
              ["Failed", a.stats.failed],
              ...(a.hasCall ? ([["Confirmed by reply", a.stats.confirmed]] as const) : []),
              ["Following now", a.stats.active],
            ] as const
          ).map(([label, n]) => (
            <div key={label} className="rounded-lg bg-muted/30 px-3 py-2">
              <div className="text-lg font-semibold tabular-nums">{n}</div>
              <div className="text-2xs text-muted-foreground">
                {label}
                {label !== "Following now" ? " · 30 days" : ""}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-left"
        >
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 text-muted-foreground transition-transform",
              open && "rotate-90",
            )}
          />
          <span className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
            Steps
          </span>
          {!open &&
            steps.map((s, i) => (
              <span key={s.id} className="flex items-center gap-1 text-xs text-muted-foreground">
                {i > 0 && <span aria-hidden>→</span>}
                {s.channel === "sms" ? (
                  <MessageSquare className="h-3 w-3" />
                ) : (
                  <Mail className="h-3 w-3" />
                )}
                {whenLabel(s.when, a.onTrigger)}
              </span>
            ))}
          {!open && dirty && (
            <span className="text-2xs text-[color:var(--color-warning)]">Unsaved</span>
          )}
        </button>
        {open &&
          steps.map((s, i) => (
            <StepEditor
              key={s.id}
              step={s}
              index={i}
              canEdit={canEdit}
              a={a}
              onChange={(next) => setSteps((all) => all.map((x) => (x.id === s.id ? next : x)))}
              onRemove={() => setSteps((all) => all.filter((x) => x.id !== s.id))}
            />
          ))}
        {open && canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={steps.length >= 6}
              onClick={() =>
                setSteps((all) => [
                  ...all,
                  {
                    id: newId(),
                    channel: "sms",
                    when: a.hasCall
                      ? { kind: "before_call", minutes: 120 }
                      : { kind: "after_trigger", minutes: 1440 },
                    body: "",
                  },
                ])
              }
            >
              <Plus className="mr-1 h-3.5 w-3.5" /> Add step
            </Button>
            <Button
              size="sm"
              disabled={!dirty || problems.length > 0 || doSave.isPending}
              onClick={() => doSave.mutate()}
            >
              {doSave.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save steps
            </Button>
            {dirty && (
              <Button size="sm" variant="ghost" onClick={() => setSteps(a.steps)}>
                Undo changes
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground"
              onClick={() => setSteps(a.defaultSteps)}
            >
              Use the standard steps
            </Button>
            {problems.length > 0 && (
              <span className="text-2xs text-destructive">{problems[0]}</span>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
          Lately
        </div>
        {a.recent.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {a.enabled ? "Nothing has been due yet." : "Nothing yet. It's off."}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-left text-xs">
              <tbody>
                {a.recent.map((r, i) => (
                  <tr key={i} className="border-b border-border last:border-0 align-top">
                    <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground tabular-nums">
                      {new Date(r.at).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-2 py-1.5">
                      <Link
                        to="/inbox"
                        search={{ view: "all", lead: r.leadId }}
                        className="hover:underline"
                      >
                        {r.leadName}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-muted-foreground">
                      {r.channel === "sms" ? (
                        <MessageSquare className="mr-1 inline h-3 w-3" />
                      ) : (
                        <Mail className="mr-1 inline h-3 w-3" />
                      )}
                      {stepName(r.stepId)}
                    </td>
                    <td className={cn("whitespace-nowrap px-2 py-1.5", OUTCOME[r.outcome]?.cls)}>
                      {OUTCOME[r.outcome]?.label ?? r.outcome}
                    </td>
                    <td className="px-2 py-1.5 text-muted-foreground">{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
