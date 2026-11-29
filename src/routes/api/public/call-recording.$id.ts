/**
 * Streams one dialer call recording from Twilio, for a signed link made by
 * getRecordingLinkFn (recordings.server.ts). The link expires after ten
 * minutes and only ever names one recording, so it cannot be used to
 * browse others.
 */
import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { twilioConfig } from "@/lib/comms/comms-config.server";
import { verifyRecordingSignature } from "@/lib/comms/recordings.server";

export const Route = createFileRoute("/api/public/call-recording/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const cfg = twilioConfig();
        if (!cfg.ok) return new Response("Not configured", { status: 503 });
        const url = new URL(request.url);
        const exp = Number(url.searchParams.get("exp"));
        const sig = url.searchParams.get("sig") ?? "";
        if (!verifyRecordingSignature(params.id, exp, sig, cfg.config.authToken))
          return new Response("Link expired", { status: 403 });

        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- crm_* tables are ahead of the generated types
        const { data } = await (supabaseAdmin as any)
          .from("crm_call_recordings")
          .select("recording_url, status")
          .eq("id", params.id)
          .maybeSingle();
        if (!data?.recording_url || data.status !== "available")
          return new Response("Not found", { status: 404 });
        // Only ever fetch from Twilio's API host, whatever the row says.
        const src = new URL(`${data.recording_url}.mp3`);
        if (src.hostname !== "api.twilio.com") return new Response("Not found", { status: 404 });

        const upstream = await fetch(src, {
          headers: {
            Authorization: `Basic ${Buffer.from(`${cfg.config.accountSid}:${cfg.config.authToken}`).toString("base64")}`,
            ...(request.headers.get("range") ? { Range: request.headers.get("range")! } : {}),
          },
        });
        if (!upstream.ok && upstream.status !== 206)
          return new Response("Recording unavailable", { status: 502 });
        const headers = new Headers({
          "content-type": "audio/mpeg",
          "cache-control": "private, max-age=600",
        });
        for (const h of ["content-length", "content-range", "accept-ranges"]) {
          const v = upstream.headers.get(h);
          if (v) headers.set(h, v);
        }
        return new Response(upstream.body, { status: upstream.status, headers });
      },
    },
  },
});
