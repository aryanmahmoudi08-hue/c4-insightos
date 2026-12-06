/** The rows of a conversation: day breaks, journey lines and message bubbles. */
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowRightLeft,
  ChevronDown,
  CircleDollarSign,
  FileText,
  Film,
  MousePointerClick,
  Phone,
  PhoneCall,
  Play,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { getRecordingLinkFn } from "@/lib/comms/dialer.functions";
import type { ConvItem, ConvMessage } from "@/lib/conversation";
import type { JourneyKind, JourneyStep } from "@/lib/lead-journey";

const ICON: Record<JourneyKind, typeof Film> = {
  source: Sparkles,
  touch: Film,
  apply: FileText,
  call: PhoneCall,
  stage: ArrowRightLeft,
  payment: CircleDollarSign,
  event: MousePointerClick,
};

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const dayLabel = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(date, today)) return "Today";
  if (same(date, yest)) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
};
const usd = (cents: number) =>
  `$${(cents / 100).toLocaleString(undefined, { maximumFractionDigits: cents % 100 ? 2 : 0 })}`;
const dur = (s: number | null) =>
  s == null ? null : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const CALL_STATUS: Record<string, string> = {
  queued: "Not connected",
  initiated: "Dialing",
  ringing: "Ringing",
  answered: "In progress",
  completed: "Connected",
  busy: "Busy",
  no_answer: "No answer",
  failed: "Failed",
  canceled: "Hung up before answer",
  missed: "Missed",
};
const TEXT_STATUS: Record<string, string> = {
  queued: "Queued",
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
  undelivered: "Not delivered",
};

function Step({ step }: { step: JourneyStep }) {
  const Icon = ICON[step.kind];
  return (
    <div
      className={cn(
        "flex items-start gap-2 px-1 text-xs text-muted-foreground",
        step.tone === "good" && "[&_b]:text-[color:var(--color-success)]",
        step.tone === "bad" && "[&_b]:text-destructive",
      )}
    >
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        <b className="font-medium text-foreground">
          {step.amountCents != null ? `${usd(step.amountCents)} · ` : ""}
          {step.title}
        </b>
        {step.detail ? <span> · {step.detail}</span> : null}
      </span>
      <span className="shrink-0 text-2xs tabular-nums">{time(step.at)}</span>
    </div>
  );
}

function Fold({ steps }: { steps: JourneyStep[] }) {
  const [open, setOpen] = useState(false);
  if (open)
    return (
      <div className="space-y-1.5">
        {steps.map((s, i) => (
          <Step key={i} step={s} />
        ))}
      </div>
    );
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left text-xs text-muted-foreground hover:text-foreground"
    >
      <ChevronDown className="h-3.5 w-3.5" />
      <span>
        {steps.length} journey steps · {steps[0].title} … {steps[steps.length - 1].title}
      </span>
    </button>
  );
}

function Recording({ orgId, id }: { orgId: string; id: string }) {
  const link = useServerFn(getRecordingLinkFn);
  const [url, setUrl] = useState<string | null>(null);
  if (url) return <audio controls autoPlay src={url} className="mt-2 w-full max-w-sm" />;
  return (
    <button
      type="button"
      className="mt-1 inline-flex items-center gap-1 text-2xs text-foreground underline-offset-2 hover:underline"
      onClick={async () => {
        try {
          setUrl((await link({ data: { orgId, recordingId: id } })).url);
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Couldn't load the recording");
        }
      }}
    >
      <Play className="h-3 w-3" /> Play recording
    </button>
  );
}

function Message({ m, orgId }: { m: ConvMessage; orgId: string }) {
  if (m.kind === "note")
    return (
      <div className="rounded-lg border border-[color:var(--color-warning)]/40 bg-[color:var(--color-warning)]/[0.07] px-3 py-2 text-xs">
        <div className="mb-0.5 text-2xs text-muted-foreground">
          Team note{m.author ? ` · ${m.author}` : ""} · {time(m.at)}
        </div>
        <div className="whitespace-pre-wrap">{m.body}</div>
      </div>
    );
  if (m.kind === "call") {
    const length = dur(m.durationSeconds);
    return (
      <div className="flex max-w-[85%] items-start gap-2.5 rounded-xl border border-border bg-muted/30 px-3 py-2 text-xs">
        <Phone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <div className="font-medium">
            {m.direction === "inbound" ? "They called" : `${m.author ?? "Someone"} called`} ·{" "}
            {CALL_STATUS[m.status] ?? m.status}
            {length && m.durationSeconds ? ` · ${length}` : ""}
          </div>
          {m.disposition && <div className="text-muted-foreground">{m.disposition}</div>}
          {m.notes && <div className="whitespace-pre-wrap text-muted-foreground">{m.notes}</div>}
          {m.recordingIds.map((id) => (
            <Recording key={id} orgId={orgId} id={id} />
          ))}
          <div className="mt-0.5 text-2xs text-muted-foreground">{time(m.at)}</div>
        </div>
      </div>
    );
  }
  const out = m.direction === "outbound";
  const meta = [
    m.service ?? "Text",
    out ? (m.blast ? `Blast: ${m.blast}` : m.author) : null,
    time(m.at),
    out ? (TEXT_STATUS[m.status] ?? m.status) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      className={cn("flex max-w-[80%] flex-col gap-0.5", out ? "ml-auto items-end" : "items-start")}
    >
      <div
        className={cn(
          "whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-snug",
          out ? "rounded-br-md bg-accent text-accent-foreground" : "rounded-bl-md bg-muted",
          m.blast && "border border-dashed border-accent bg-transparent text-foreground",
          m.status === "failed" && "opacity-60",
        )}
      >
        {m.body}
      </div>
      <div
        className={cn(
          "text-2xs",
          m.status === "failed" ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {meta}
      </div>
    </div>
  );
}

export function ThreadItems({ items, orgId }: { items: ConvItem[]; orgId: string }) {
  return (
    <div className="flex flex-col gap-2.5">
      {items.map((it) =>
        it.type === "day" ? (
          <div key={it.key} className="py-1 text-center text-2xs text-muted-foreground">
            {dayLabel(it.day)}
          </div>
        ) : it.type === "step" ? (
          <Step key={it.key} step={it.step} />
        ) : it.type === "fold" ? (
          <Fold key={it.key} steps={it.steps} />
        ) : (
          <Message key={it.key} m={it.message} orgId={orgId} />
        ),
      )}
    </div>
  );
}
