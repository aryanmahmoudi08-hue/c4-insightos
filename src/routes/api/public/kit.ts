/**
 * Kit's webhook: subscriber activity (forms, sequences, tags, unsubscribes,
 * bounces, spam reports) for one workspace's Kit account. Ascend OS registers
 * this URL in Kit itself when a workspace connects (kit.server.ts), with
 * ?connection_id= naming that workspace's connection. Every delivery's
 * X-Kit-Signature is checked against the endpoint's secret before the body
 * is read.
 */
import { createFileRoute } from "@tanstack/react-router";
import { withRejectionLog } from "@/lib/webhook-rejections.server";

export const Route = createFileRoute("/api/public/kit")({
  server: {
    handlers: {
      POST: withRejectionLog("kit", async ({ request }) => {
        const raw = await request.text();
        const connectionId = new URL(request.url).searchParams.get("connection_id");
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { handleKitDelivery } = await import("@/lib/kit.server");
        const result = await handleKitDelivery(
          supabaseAdmin,
          connectionId,
          raw,
          request.headers.get("x-kit-signature"),
        );
        return Response.json(result.body, { status: result.status });
      }),
    },
  },
});
