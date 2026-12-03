import { supabaseAdmin } from "@/integrations/supabase/client.server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The reason a route gave for refusing: its JSON `error`/`message`, else
 *  the status. Reads a clone, so the response still goes out untouched. */
export async function rejectionReason(res: Response): Promise<string> {
  try {
    const body = (await res.clone().json()) as { error?: unknown; message?: unknown };
    if (typeof body?.error === "string" && body.error.trim()) return body.error.trim();
    if (typeof body?.message === "string" && body.message.trim()) return body.message.trim();
  } catch {
    /* not JSON */
  }
  return `HTTP ${res.status}`;
}

type Db = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<unknown> };

async function record(
  db: Db,
  request: Request,
  connectorId: string,
  status: number,
  reason: string,
) {
  const id = new URL(request.url).searchParams.get("connection_id");
  if (!id || !UUID.test(id)) return;
  try {
    await db.rpc("record_webhook_rejection", {
      _connection_id: id,
      _connector_id: connectorId,
      _status: status,
      _reason: reason,
    });
  } catch (e) {
    // Never let the log get in the way of answering the provider.
    console.error(`[${connectorId}] couldn't record a webhook rejection`, e);
  }
}

/**
 * Wraps a provider's webhook handler so every request it refuses (4xx/5xx,
 * or a crash) is noted against the connection it was aimed at — shown on
 * the Integrations page. Without it a broken webhook looked the same as a
 * quiet one: refusals never reach raw_payloads and the host keeps no logs.
 * The request body is never read here.
 */
export function withRejectionLog<C extends { request: Request }>(
  connectorId: string,
  handler: (ctx: C) => Promise<Response>,
  db: Db = supabaseAdmin as unknown as Db,
) {
  return async (ctx: C): Promise<Response> => {
    let res: Response;
    try {
      res = await handler(ctx);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await record(db, ctx.request, connectorId, 500, `Crashed: ${message}`);
      throw e;
    }
    if (res.status >= 400) {
      await record(db, ctx.request, connectorId, res.status, await rejectionReason(res));
    }
    return res;
  };
}
