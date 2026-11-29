/**
 * A lead's dialer calls and texts, newest first: who called, the outcome,
 * how long, and the recording to play; every text in and out.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { MessageSquare, Phone, Play } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { getRecordingLinkFn } from "@/lib/comms/dialer.functions";

type CallRow = {
  id: string;
  status: string;
  disposition: string | null;
  notes: string | null;
  duration_seconds: number | null;
  created_at: string;
  created_by: string | null;
  crm_call_recordings: Array<{ id: string; status: string; duration_seconds: number | null }>;
};
type TextRow = {
  id: string;
  direction: "inbound" | "outbound" | "internal";
  status: string;
  body_text: string | null;
  created_at: string;
};

const STATUS_LABEL: Record<string, string> = {
  queued: "Not connected",
  initiated: "Dialing",
  ringing: "Ringing",
  answered: "In progress",
  completed: "Connected",
  busy: "Busy",
  no_answer: "No answer",
  failed: "Failed",
  canceled: "Hung up before answer",
};

const dur = (s: number | null) =>
  s == null ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

export function LeadCommsHistory({ orgId, leadId }: { orgId: string; leadId: string }) {
  const recordingLink = useServerFn(getRecordingLinkFn);
  const [playing, setPlaying] = useState<{ id: string; url: string } | null>(null);

  // crm_* tables are ahead of the generated types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb = supabase as any;
  const { data: calls = [] } = useQuery({
    queryKey: ["lead-dialer-calls", orgId, leadId],
    queryFn: async (): Promise<CallRow[]> => {
      const { data, error } = await sb
        .from("crm_call_sessions")
        .select(
          "id, status, disposition, notes, duration_seconds, created_at, created_by, crm_call_recordings(id, status, duration_seconds)",
        )
        .eq("org_id", orgId)
        .eq("legacy_lead_id", leadId)
        .eq("direction", "outbound")
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: texts = [] } = useQuery({
    queryKey: ["lead-texts", orgId, leadId],
    queryFn: async (): Promise<TextRow[]> => {
      const { data: threads } = await sb
        .from("crm_communication_threads")
        .select("id")
        .eq("org_id", orgId)
        .eq("legacy_lead_id", leadId)
        .eq("channel", "sms");
      const ids = ((threads ?? []) as Array<{ id: string }>).map((t) => t.id);
      if (!ids.length) return [];
      const { data, error } = await sb
        .from("crm_communication_messages")
        .select("id, direction, status, body_text, created_at")
        .in("thread_id", ids)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const play = async (recordingId: string) => {
    try {
      const { url } = await recordingLink({ data: { orgId, recordingId } });
      setPlaying({ id: recordingId, url });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load the recording");
    }
  };

  const items = [
    ...calls.map((c) => ({ kind: "call" as const, at: c.created_at, c })),
    ...texts.map((t) => ({ kind: "text" as const, at: t.created_at, t })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  if (!items.length)
    return (
      <p className="rounded-md bg-muted/30 p-3 text-xs text-muted-foreground">
        No dialer calls or texts with this lead yet.
      </p>
    );

  return (
    <ul className="space-y-2">
      {items.map((it) =>
        it.kind === "call" ? (
          <li key={`c${it.c.id}`} className="rounded-md border border-border p-3 text-xs">
            <div className="flex items-center gap-2">
              <Phone className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="font-medium">{STATUS_LABEL[it.c.status] ?? it.c.status}</span>
              {it.c.duration_seconds ? (
                <span className="tabular-nums text-muted-foreground">
                  {dur(it.c.duration_seconds)}
                </span>
              ) : null}
              <span className="ml-auto text-muted-foreground">{when(it.c.created_at)}</span>
            </div>
            {it.c.disposition && <div className="mt-1">{it.c.disposition}</div>}
            {it.c.notes && <div className="mt-1 text-muted-foreground">{it.c.notes}</div>}
            {it.c.crm_call_recordings
              .filter((r) => r.status === "available")
              .map((r) =>
                playing?.id === r.id ? (
                  // eslint-disable-next-line jsx-a11y/media-has-caption -- call audio has no captions
                  <audio key={r.id} controls autoPlay src={playing.url} className="mt-2 w-full" />
                ) : (
                  <Button
                    key={r.id}
                    size="sm"
                    variant="ghost"
                    className="mt-1 h-7 px-2"
                    onClick={() => play(r.id)}
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span className="ml-1">Play recording {dur(r.duration_seconds)}</span>
                  </Button>
                ),
              )}
          </li>
        ) : (
          <li
            key={`t${it.t.id}`}
            className={
              it.t.direction === "inbound"
                ? "mr-8 rounded-md bg-muted/40 p-3 text-xs"
                : "ml-8 rounded-md border border-border p-3 text-xs"
            }
          >
            <div className="flex items-center gap-2 text-muted-foreground">
              <MessageSquare className="h-3.5 w-3.5" />
              <span>{it.t.direction === "inbound" ? "Lead replied" : `Text · ${it.t.status}`}</span>
              <span className="ml-auto">{when(it.t.created_at)}</span>
            </div>
            <div className="mt-1 whitespace-pre-wrap">{it.t.body_text}</div>
          </li>
        ),
      )}
    </ul>
  );
}
