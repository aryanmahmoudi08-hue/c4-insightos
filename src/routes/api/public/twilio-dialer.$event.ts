/**
 * Twilio callbacks for calls placed from a rep's browser (the dialer).
 *
 *   connect    the TwiML App's Voice URL. Twilio asks what to do with a call
 *              the browser started; we dial the lead stored on the session.
 *   notice     played to the lead on answer: the recording notice.
 *   status     the lead leg's progress: ringing, answered, completed, …
 *   recording  the recording is ready (or there is none).
 *
 * Every request must carry a valid X-Twilio-Signature for the exact URL
 * Twilio was given, which is why all URLs are built from
 * TWILIO_WEBHOOK_BASE_URL. Inbound calls and texts stay on
 * /api/public/twilio/$event.
 */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { twilioConfig } from "@/lib/comms/comms-config.server";
import {
  FINAL_CALL_STATUSES,
  dialLeadTwiml,
  emptyTwiml,
  noticeTwiml,
  sayAndHangUpTwiml,
  sessionStatusFromTwilio,
} from "@/lib/comms/dialer-twiml";
import { SESSION_CONNECT_WINDOW_MS } from "@/lib/comms/dialer.server";
import { userIdFromVoiceIdentity } from "@/lib/comms/twilio-voice-token";
import { validateTwilioSignature } from "@/lib/twilio-signature";
import { lifecycleEventsFromTwilioVoice } from "@/lib/crm-lifecycle-ingestion";
import { captureLifecycleEvent } from "@/lib/lifecycle-events";
import { parseStoredSettings } from "@/lib/workspace-settings.functions";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* tables are ahead of the generated types
const db = supabaseAdmin as any;
const EVENTS = new Set(["connect", "notice", "status", "recording"]);
const xml = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/xml; charset=utf-8" } });

type Session = {
  id: string;
  org_id: string;
  legacy_lead_id: string | null;
  created_by: string | null;
  status: string;
  to_address: string | null;
  from_address: string | null;
  created_at: string;
  answered_at: string | null;
  metadata: Record<string, unknown> | null;
};

async function loadSession(id: string | null): Promise<Session | null> {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await db
    .from("crm_call_sessions")
    .select(
      "id, org_id, legacy_lead_id, created_by, status, to_address, from_address, created_at, answered_at, metadata",
    )
    .eq("id", id)
    .maybeSingle();
  return (data as Session | null) ?? null;
}

async function handleConnect(base: string, p: Record<string, string>) {
  const session = await loadSession(p.sessionId ?? null);
  const caller = userIdFromVoiceIdentity(p.From);
  // The session must be this rep's own, fresh, and never connected before.
  if (
    !session ||
    !caller ||
    session.created_by !== caller ||
    session.status !== "queued" ||
    Date.now() - new Date(session.created_at).getTime() > SESSION_CONNECT_WINDOW_MS ||
    !session.to_address ||
    !session.from_address
  ) {
    return xml(sayAndHangUpTwiml("This call could not be placed. Please try again from the lead."));
  }
  const { data: org } = await db
    .from("organizations")
    .select("settings")
    .eq("id", session.org_id)
    .maybeSingle();
  const record = parseStoredSettings((org?.settings ?? {}) as Record<string, unknown>).comms
    .recordCalls;

  // Claim it: only the first connect for a session proceeds.
  const { data: claimed } = await db
    .from("crm_call_sessions")
    .update({
      status: "initiated",
      external_call_id: p.CallSid ?? null,
      started_at: new Date().toISOString(),
      metadata: {
        ...(session.metadata ?? {}),
        parent_call_sid: p.CallSid ?? null,
        recorded: record,
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", session.id)
    .eq("status", "queued")
    .select("id")
    .maybeSingle();
  if (!claimed) return xml(sayAndHangUpTwiml("This call was already placed."));

  const q = `session=${session.id}`;
  return xml(
    dialLeadTwiml({
      leadNumber: session.to_address,
      callerId: session.from_address,
      noticeUrl: `${base}/api/public/twilio-dialer/notice?${q}`,
      statusUrl: `${base}/api/public/twilio-dialer/status?${q}`,
      recordingUrl: `${base}/api/public/twilio-dialer/recording?${q}`,
      record,
    }),
  );
}

async function handleStatus(session: Session, p: Record<string, string>) {
  const status = sessionStatusFromTwilio(p.CallStatus);
  if (!status) return;
  // Callbacks can arrive out of order; a finished call stays finished.
  if (FINAL_CALL_STATUSES.has(session.status)) return;
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { status, updated_at: now };
  if (status === "answered" && !session.answered_at) patch.answered_at = now;
  if (FINAL_CALL_STATUSES.has(status)) {
    patch.completed_at = now;
    if (p.CallDuration) patch.duration_seconds = Number(p.CallDuration) || 0;
    patch.metadata = { ...(session.metadata ?? {}), lead_call_sid: p.CallSid ?? null };
  }
  await db.from("crm_call_sessions").update(patch).eq("id", session.id);

  // Dial attempts and connections feed speed-to-lead and dial metrics, the
  // same way an inbound-dialer call does.
  const events = lifecycleEventsFromTwilioVoice({
    orgId: session.org_id,
    leadId: session.legacy_lead_id,
    providerEventId: `dialer:${p.CallSid ?? session.id}`,
    callSid: p.CallSid ?? null,
    callStatus: status,
    occurredAt: p.Timestamp ?? now,
    repId: session.created_by,
  });
  for (const e of events) await captureLifecycleEvent(supabaseAdmin, e).catch(() => {});
}

async function handleRecording(session: Session, p: Record<string, string>) {
  if (!p.RecordingSid) return;
  const status =
    p.RecordingStatus === "completed"
      ? "available"
      : p.RecordingStatus === "absent"
        ? "absent"
        : p.RecordingStatus === "failed"
          ? "failed"
          : "processing";
  await db.from("crm_call_recordings").upsert(
    {
      org_id: session.org_id,
      call_session_id: session.id,
      provider: "twilio",
      external_recording_id: p.RecordingSid,
      status,
      recording_url: p.RecordingUrl ?? null,
      duration_seconds: p.RecordingDuration ? Number(p.RecordingDuration) : null,
      content_type: "audio/mpeg",
      metadata: { channels: p.RecordingChannels ?? null, source: p.RecordingSource ?? null },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "provider,external_recording_id" },
  );
}

export const Route = createFileRoute("/api/public/twilio-dialer/$event")({
  server: {
    handlers: {
      POST: async ({ request, params }) => {
        if (!EVENTS.has(params.event)) return new Response("Not found", { status: 404 });
        const cfg = twilioConfig();
        if (!cfg.ok) return new Response("Dialer not configured", { status: 503 });

        const incoming = new URL(request.url);
        const signedUrl = `${cfg.config.baseUrl}${incoming.pathname}${incoming.search}`;
        const form = await request.formData();
        const p: Record<string, string> = {};
        for (const [k, v] of form.entries()) if (typeof v === "string") p[k] = v;
        const signature = request.headers.get("x-twilio-signature") ?? "";
        if (
          !signature ||
          !(await validateTwilioSignature(cfg.config.authToken, signature, signedUrl, p))
        )
          return new Response("Invalid signature", { status: 401 });

        try {
          if (params.event === "connect") return await handleConnect(cfg.config.baseUrl, p);
          if (params.event === "notice") return xml(noticeTwiml());
          const session = await loadSession(incoming.searchParams.get("session"));
          if (!session) return xml(emptyTwiml());
          if (params.event === "status") await handleStatus(session, p);
          else await handleRecording(session, p);
          return xml(emptyTwiml());
        } catch (err) {
          console.error(`[twilio-dialer] ${params.event}`, err);
          // A 500 makes Twilio retry the status/recording callback.
          return params.event === "connect"
            ? xml(sayAndHangUpTwiml("Something went wrong placing this call."))
            : new Response("Error", { status: 500 });
        }
      },
    },
  },
});
