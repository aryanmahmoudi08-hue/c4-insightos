/**
 * Resend's webhook: delivery events for email Ascend OS sent, and replies to
 * a workspace's sending domain. Register https://<app>/api/public/resend in
 * Resend -> Webhooks with the email.* events, and put its signing secret in
 * RESEND_WEBHOOK_SECRET. Every request is checked against that signature
 * (resend-signature.ts) before anything is read from it; what each event does
 * is in resend-webhook.server.ts.
 *
 * One Resend account serves every workspace, so there's no ?connection_id=
 * here: the workspace comes from the email the event is about.
 */
import { createFileRoute } from "@tanstack/react-router";
import { resendConfig } from "@/lib/comms/comms-config.server";
import { verifySvix } from "@/lib/comms/resend-signature";

export const Route = createFileRoute("/api/public/resend")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const cfg = resendConfig();
        if (!cfg.ok) return Response.json({ error: "Email not configured" }, { status: 503 });
        const raw = await request.text();
        const h = request.headers;
        const check = verifySvix(
          cfg.config.webhookSecret,
          {
            id: h.get("svix-id"),
            timestamp: h.get("svix-timestamp"),
            signature: h.get("svix-signature"),
          },
          raw,
        );
        if (!check.ok) return Response.json({ error: check.reason }, { status: 401 });

        let evt: unknown;
        try {
          evt = JSON.parse(raw);
        } catch {
          return Response.json({ error: "Body isn't JSON" }, { status: 400 });
        }
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { handleResendEvent } = await import("@/lib/comms/resend-webhook.server");
          const result = await handleResendEvent(
            supabaseAdmin,
            h.get("svix-id")!,
            evt as Parameters<typeof handleResendEvent>[2],
          );
          return Response.json({ ok: true, result });
        } catch (err) {
          console.error("[resend] webhook", err);
          // 5xx makes Resend retry with the same svix-id.
          return Response.json({ error: "Couldn't process the event" }, { status: 500 });
        }
      },
    },
  },
});
