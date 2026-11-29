/**
 * The floating bar for the call in progress: who, how long, mute, keypad,
 * hang up. When the call ends it asks for the outcome, which is saved on the
 * call so the lead's history says what happened, not just that a call did.
 */
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Grid3x3, Loader2, Mic, MicOff, PhoneOff, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useCurrentOrg } from "@/hooks/use-auth";
import { CALL_DISPOSITIONS, saveCallDispositionFn } from "@/lib/comms/dialer.functions";
import { useDialer } from "./dialer-provider";

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

const PHASE_LABEL = {
  idle: "",
  connecting: "Connecting…",
  ringing: "Ringing…",
  "in-call": "",
  ended: "Call ended",
} as const;

export function CallBar() {
  const { call, hangUp, toggleMute, sendDigits, dismiss } = useDialer();
  const { data: org } = useCurrentOrg();
  const orgId = (org as { org_id?: string } | undefined)?.org_id;
  const save = useServerFn(saveCallDispositionFn);
  const [now, setNow] = useState(Date.now());
  const [keypad, setKeypad] = useState(false);
  const [outcome, setOutcome] = useState<(typeof CALL_DISPOSITIONS)[number] | null>(null);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (call?.phase !== "in-call") return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [call?.phase]);
  useEffect(() => {
    setOutcome(null);
    setNotes("");
    setKeypad(false);
  }, [call?.sessionId]);

  if (!call) return null;
  const live = call.phase !== "ended";
  const elapsed = call.startedAt ? (call.endedAt ?? now) - call.startedAt : 0;

  const submit = async () => {
    if (!orgId || !outcome) return;
    setSaving(true);
    try {
      await save({
        data: { orgId, sessionId: call.sessionId, disposition: outcome, notes: notes || null },
      });
      toast.success("Call logged");
      dismiss();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="Active call"
      className="fixed bottom-4 right-4 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card/95 p-4 shadow-2xl backdrop-blur"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{call.leadName ?? call.to}</div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {call.to}
            {" · "}
            {call.phase === "in-call" || (call.phase === "ended" && call.startedAt)
              ? clock(elapsed)
              : PHASE_LABEL[call.phase]}
          </div>
        </div>
        {!live && (
          <button
            type="button"
            aria-label="Close"
            onClick={dismiss}
            className="rounded p-1 text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {call.error && <p className="mt-2 text-xs text-destructive">{call.error}</p>}

      {live ? (
        <>
          <div className="mt-3 flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={toggleMute}
              disabled={call.phase !== "in-call"}
              aria-pressed={call.muted}
            >
              {call.muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              <span className="ml-1.5">{call.muted ? "Unmute" : "Mute"}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setKeypad((k) => !k)}
              disabled={call.phase !== "in-call"}
              aria-pressed={keypad}
            >
              <Grid3x3 className="h-4 w-4" />
            </Button>
            <Button size="sm" variant="destructive" className="ml-auto" onClick={hangUp}>
              <PhoneOff className="h-4 w-4" />
              <span className="ml-1.5">Hang up</span>
            </Button>
          </div>
          {keypad && (
            <div className="mt-3 grid grid-cols-3 gap-1.5">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"].map((d) => (
                <Button key={d} size="sm" variant="secondary" onClick={() => sendDigits(d)}>
                  {d}
                </Button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="mt-3 space-y-2">
          <div className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
            How did it go?
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CALL_DISPOSITIONS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setOutcome(d)}
                aria-pressed={outcome === d}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-2xs transition-colors",
                  outcome === d
                    ? "border-[color:var(--color-accent)] bg-[color:var(--color-accent)]/15 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted/50",
                )}
              >
                {d}
              </button>
            ))}
          </div>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (optional)"
            rows={2}
            className="text-xs"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={dismiss}>
              Skip
            </Button>
            <Button size="sm" disabled={!outcome || saving} onClick={submit}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Save
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
